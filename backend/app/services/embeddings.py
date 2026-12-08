"""FastEmbed model singletons (dense, sparse, cross-encoder).

All three run on ONNX Runtime / CPU — no PyTorch, no GPU, no network at query
time. The models are downloaded once (~150 MB total) into the HuggingFace cache
on first use.

Loading is lazy and guarded by a lock so that concurrent requests during the
first-run download block rather than each spawning their own load. `warm()` is
called from the FastAPI lifespan on a background thread so the server starts
accepting connections immediately.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass

from app.core.config import settings
from app.core.logging import get_logger

logger = get_logger(__name__)

# bge-small-en-v1.5 produces 384-dimensional vectors. Hard-coded rather than
# probed so the Qdrant collection can be created before any text is embedded.
DENSE_DIM = 384

_lock = threading.Lock()
_dense = None
_sparse = None
_reranker = None
_warm = False


@dataclass(frozen=True)
class SparseVector:
    """Framework-agnostic sparse vector (term index -> weight)."""

    indices: list[int]
    values: list[float]


def _load_dense():
    global _dense
    if _dense is None:
        from fastembed import TextEmbedding

        logger.info("Loading dense embedding model: %s", settings.dense_model)
        _dense = TextEmbedding(
            model_name=settings.dense_model, cache_dir=str(settings.models_dir)
        )
    return _dense


def _load_sparse():
    global _sparse
    if _sparse is None:
        from fastembed import SparseTextEmbedding

        logger.info("Loading sparse embedding model: %s", settings.sparse_model)
        _sparse = SparseTextEmbedding(
            model_name=settings.sparse_model, cache_dir=str(settings.models_dir)
        )
    return _sparse


def _load_reranker():
    global _reranker
    if _reranker is None:
        from fastembed.rerank.cross_encoder import TextCrossEncoder

        logger.info("Loading reranker model: %s", settings.rerank_model)
        _reranker = TextCrossEncoder(
            model_name=settings.rerank_model, cache_dir=str(settings.models_dir)
        )
    return _reranker


def warm() -> None:
    """Load every model up front. Safe to call repeatedly."""
    global _warm
    with _lock:
        if _warm:
            return
        _load_dense()
        _load_sparse()
        _load_reranker()
        _warm = True
        logger.info("Embedding models ready")


def is_warm() -> bool:
    return _warm


# --------------------------------------------------------------------------
# Dense
# --------------------------------------------------------------------------
def embed_documents(texts: list[str]) -> list[list[float]]:
    """Embed passages for storage."""
    if not texts:
        return []
    with _lock:
        model = _load_dense()
    return [vec.tolist() for vec in model.embed(texts)]


def embed_query(text: str) -> list[float]:
    """Embed a question.

    `query_embed` matters for bge-style models: they are trained with an
    instruction prefix on the query side only, and skipping it measurably hurts
    recall.
    """
    with _lock:
        model = _load_dense()
    return next(iter(model.query_embed([text]))).tolist()


# --------------------------------------------------------------------------
# Sparse (BM25)
# --------------------------------------------------------------------------
def _to_sparse(raw) -> SparseVector:
    return SparseVector(
        indices=[int(i) for i in raw.indices],
        values=[float(v) for v in raw.values],
    )


def sparse_documents(texts: list[str]) -> list[SparseVector]:
    if not texts:
        return []
    with _lock:
        model = _load_sparse()
    return [_to_sparse(raw) for raw in model.embed(texts)]


def sparse_query(text: str) -> SparseVector:
    with _lock:
        model = _load_sparse()
    return _to_sparse(next(iter(model.query_embed([text]))))


# --------------------------------------------------------------------------
# Reranking
# --------------------------------------------------------------------------
def rerank(query: str, documents: list[str]) -> list[float]:
    """Score each document against the query with the cross-encoder.

    Returns raw logits (roughly -11..+11), not probabilities — higher is more
    relevant. Compared against `settings.relevance_floor`.
    """
    if not documents:
        return []
    with _lock:
        model = _load_reranker()
    return [float(score) for score in model.rerank(query, documents)]
