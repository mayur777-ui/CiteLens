"""Qdrant in embedded (local) mode: hybrid dense + sparse search.

Runs in-process against a directory on disk — no Docker, no server.

Two behaviours of local mode are load-bearing and were verified experimentally
before this module was written:

1. `prefetch` + `FusionQuery(RRF)` *is* supported, so fusion happens inside the
   engine rather than being re-implemented here.
2. A top-level `query_filter` is **silently ignored** on fusion queries. The
   filter has to be attached to each `Prefetch` branch instead. Getting this
   wrong leaks chunks from documents the user did not select, with no error to
   warn you. We set it in both places: on each branch (which actually works) and
   at the top level (harmless, and correct if local mode ever gains support).
"""

from __future__ import annotations

import threading
import uuid
from dataclasses import dataclass

from qdrant_client import QdrantClient, models

from app.core.config import settings
from app.core.logging import get_logger
from app.services.chunker import Chunk, Rect
from app.services.embeddings import DENSE_DIM, SparseVector

logger = get_logger(__name__)

COLLECTION = "documents"
DENSE_VECTOR = "dense"
SPARSE_VECTOR = "sparse"

# Stable namespace so re-ingesting a document overwrites its old points
# instead of duplicating them.
_POINT_NAMESPACE = uuid.UUID("6f9619ff-8b86-d011-b42d-00c04fc964ff")

_client: QdrantClient | None = None
_lock = threading.RLock()


@dataclass(frozen=True)
class Hit:
    document_id: str
    filename: str
    page: int
    chunk_index: int
    text: str
    rects: list[Rect]
    score: float


def _point_id(document_id: str, chunk_index: int) -> str:
    return str(uuid.uuid5(_POINT_NAMESPACE, f"{document_id}:{chunk_index}"))


def get_client() -> QdrantClient:
    """Open (once) the on-disk collection."""
    global _client
    with _lock:
        if _client is None:
            settings.ensure_dirs()
            _client = QdrantClient(path=str(settings.qdrant_dir))
            _ensure_collection(_client)
            _relax_sqlite_durability(_client)
        return _client


def _relax_sqlite_durability(client: QdrantClient) -> None:
    """Switch the local store's sqlite file to WAL with `synchronous=OFF`.

    Qdrant's local persistence layer commits — and therefore fsyncs — once per
    *point*. Measured on this project: ~133 ms per point, so a 750-chunk book
    took ~100 s to store. With WAL and relaxed sync it drops to ~1 ms per point,
    a 100x improvement, with identical query results.

    The trade-off is durability: an OS crash or power loss mid-write could leave
    the vector store corrupt. That is acceptable here because it is a derived
    cache — the uploaded PDFs are the source of truth and any document can be
    re-ingested. It is *not* the setting to copy into a system of record.

    This reaches into qdrant-client internals, so every step is defensive: if
    the library's structure changes, we log and carry on with the slow path
    rather than breaking ingestion.
    """
    try:
        local = getattr(client, "_client", None)
        collections = getattr(local, "collections", None)
        if not collections:
            return

        tuned = 0
        for collection in collections.values():
            connection = getattr(getattr(collection, "storage", None), "storage", None)
            if connection is None:
                continue
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute("PRAGMA synchronous=OFF")
            tuned += 1

        if tuned:
            logger.debug("Relaxed sqlite durability on %d local store(s)", tuned)
        else:
            logger.warning(
                "Could not tune Qdrant local storage; ingestion will be slower "
                "than expected (qdrant-client internals may have changed)."
            )
    except Exception as exc:  # never let an optimisation break startup
        logger.warning("Skipping Qdrant sqlite tuning: %s", exc)


def _ensure_collection(client: QdrantClient) -> None:
    if client.collection_exists(COLLECTION):
        return

    client.create_collection(
        collection_name=COLLECTION,
        vectors_config={
            DENSE_VECTOR: models.VectorParams(
                size=DENSE_DIM, distance=models.Distance.COSINE
            )
        },
        # IDF must be enabled here: fastembed's BM25 emits raw term frequencies
        # and relies on Qdrant to apply the inverse-document-frequency weighting.
        sparse_vectors_config={
            SPARSE_VECTOR: models.SparseVectorParams(modifier=models.Modifier.IDF)
        },
    )
    client.create_payload_index(
        collection_name=COLLECTION,
        field_name="document_id",
        field_schema=models.PayloadSchemaType.KEYWORD,
    )
    logger.info("Created Qdrant collection %r", COLLECTION)


def close() -> None:
    """Release the directory lock (used on shutdown)."""
    global _client
    with _lock:
        if _client is not None:
            _client.close()
            _client = None


def _to_sparse(vector: SparseVector) -> models.SparseVector:
    return models.SparseVector(indices=vector.indices, values=vector.values)


def upsert_chunks(
    *,
    document_id: str,
    filename: str,
    chunks: list[Chunk],
    dense: list[list[float]],
    sparse: list[SparseVector],
) -> None:
    """Store a document's chunks. Deterministic IDs make this idempotent."""
    if not chunks:
        return
    if not (len(chunks) == len(dense) == len(sparse)):
        raise ValueError("chunks, dense and sparse must be the same length")

    points = [
        models.PointStruct(
            id=_point_id(document_id, chunk.chunk_index),
            vector={
                DENSE_VECTOR: dense[i],
                SPARSE_VECTOR: _to_sparse(sparse[i]),
            },
            payload={
                "document_id": document_id,
                "filename": filename,
                "page": chunk.page_index,
                "chunk_index": chunk.chunk_index,
                "text": chunk.text,
                "rects": [list(rect) for rect in chunk.rects],
            },
        )
        for i, chunk in enumerate(chunks)
    ]

    client = get_client()
    with _lock:
        # Batched so a large document does not build one enormous request.
        for start in range(0, len(points), 128):
            client.upsert(collection_name=COLLECTION, points=points[start : start + 128])

    logger.info("Upserted %d chunks for document %s", len(points), document_id)


def hybrid_search(
    *,
    dense_query: list[float],
    sparse_query: SparseVector,
    document_ids: list[str] | None,
    limit: int,
) -> list[Hit]:
    """Dense + BM25 retrieval fused with Reciprocal Rank Fusion."""
    query_filter = None
    if document_ids:
        query_filter = models.Filter(
            must=[
                models.FieldCondition(
                    key="document_id", match=models.MatchAny(any=document_ids)
                )
            ]
        )

    # Over-fetch per branch so fusion has enough to work with.
    branch_limit = max(limit * 2, 20)

    client = get_client()
    with _lock:
        response = client.query_points(
            collection_name=COLLECTION,
            prefetch=[
                models.Prefetch(
                    query=dense_query,
                    using=DENSE_VECTOR,
                    limit=branch_limit,
                    filter=query_filter,  # the filter that actually applies
                ),
                models.Prefetch(
                    query=_to_sparse(sparse_query),
                    using=SPARSE_VECTOR,
                    limit=branch_limit,
                    filter=query_filter,
                ),
            ],
            query=models.FusionQuery(fusion=models.Fusion.RRF),
            query_filter=query_filter,
            limit=limit,
            with_payload=True,
        )

    hits: list[Hit] = []
    for point in response.points:
        payload = point.payload or {}
        hits.append(
            Hit(
                document_id=payload.get("document_id", ""),
                filename=payload.get("filename", ""),
                page=int(payload.get("page", 0)),
                chunk_index=int(payload.get("chunk_index", 0)),
                text=payload.get("text", ""),
                rects=[tuple(r) for r in payload.get("rects", [])],
                score=float(point.score),
            )
        )
    return hits


def sample_by_document(
    *,
    document_ids: list[str] | None,
    per_document: int,
    scan_limit: int = 4000,
) -> list[Hit]:
    """Return the opening chunks of each document, ignoring any query.

    Overview questions ("summarise these", "what are these CVs about") have no
    search target — there is no term for BM25 to match and no topic for the
    cross-encoder to score against, so ordinary retrieval discards everything.
    What they need instead is *coverage*: a few chunks from every document in
    scope. Chunks are taken in document order because the opening of a CV or a
    paper is its most identifying part.

    `score` is left at 0.0 — these hits were not ranked against anything, and
    reporting a fabricated relevance number would be misleading.

    The scan is bounded: with no documents selected this would otherwise walk an
    entire library to group it. `scan_limit` caps that, which only matters for
    libraries far larger than this store is meant to hold.
    """
    if per_document < 1:
        return []

    scroll_filter = None
    if document_ids:
        scroll_filter = models.Filter(
            must=[
                models.FieldCondition(
                    key="document_id", match=models.MatchAny(any=document_ids)
                )
            ]
        )

    client = get_client()
    with _lock:
        records, _ = client.scroll(
            collection_name=COLLECTION,
            scroll_filter=scroll_filter,
            limit=scan_limit,
            with_payload=True,
            with_vectors=False,
        )

    grouped: dict[str, list[Hit]] = {}
    for record in records:
        payload = record.payload or {}
        hit = Hit(
            document_id=payload.get("document_id", ""),
            filename=payload.get("filename", ""),
            page=int(payload.get("page", 0)),
            chunk_index=int(payload.get("chunk_index", 0)),
            text=payload.get("text", ""),
            rects=[tuple(r) for r in payload.get("rects", [])],
            score=0.0,
        )
        grouped.setdefault(hit.document_id, []).append(hit)

    # Scroll order is an implementation detail of the storage layer, so sort
    # explicitly rather than assuming points come back in insertion order.
    selected: list[Hit] = []
    for document_id in sorted(grouped):
        hits = sorted(grouped[document_id], key=lambda h: h.chunk_index)
        selected.extend(hits[:per_document])
    return selected


def delete_document(document_id: str) -> None:
    """Remove every point belonging to a document."""
    client = get_client()
    with _lock:
        client.delete(
            collection_name=COLLECTION,
            points_selector=models.FilterSelector(
                filter=models.Filter(
                    must=[
                        models.FieldCondition(
                            key="document_id",
                            match=models.MatchValue(value=document_id),
                        )
                    ]
                )
            ),
        )
    logger.info("Deleted vectors for document %s", document_id)


def count_document(document_id: str) -> int:
    client = get_client()
    with _lock:
        result = client.count(
            collection_name=COLLECTION,
            count_filter=models.Filter(
                must=[
                    models.FieldCondition(
                        key="document_id", match=models.MatchValue(value=document_id)
                    )
                ]
            ),
            exact=True,
        )
    return int(result.count)
