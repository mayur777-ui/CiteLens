"""Background ingestion pipeline: PDF file -> searchable, citable chunks.

Runs off the request thread. Progress is written to the `documents` row as it
goes, which is what the upload progress ring polls.
"""

from __future__ import annotations

import atexit
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from app.core.config import settings
from app.core.exceptions import AppError
from app.core.logging import get_logger
from app.db.models import Document, DocumentStatus
from app.db.session import session_scope
from app.services import embeddings, vector_store
from app.services.chunker import chunk_document
from app.services.pdf_parser import parse_pdf

logger = get_logger(__name__)

# Chunks embedded per batch. Small enough to report progress smoothly, large
# enough to keep ONNX batching efficient.
EMBED_BATCH = 16

# Ingestion is CPU-bound (ONNX inference). A dedicated, deliberately small pool
# keeps several uploads queued rather than fighting over cores — and keeps this
# work off the request threadpool, where a multi-minute job would starve the API.
_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ingest")
atexit.register(lambda: _executor.shutdown(wait=False, cancel_futures=True))


def submit_ingestion(document_id: str) -> None:
    """Queue a document for background ingestion."""
    _executor.submit(ingest_document, document_id)


def _update(document_id: str, **fields) -> None:
    with session_scope() as session:
        document = session.get(Document, document_id)
        if document is None:
            return
        for key, value in fields.items():
            setattr(document, key, value)


def ingest_document(document_id: str) -> None:
    """Parse, chunk, embed and index a document. Never raises."""
    with session_scope() as session:
        document = session.get(Document, document_id)
        if document is None:
            logger.warning("Ingestion requested for unknown document %s", document_id)
            return
        path = settings.uploads_dir / document.stored_name
        filename = document.filename

    try:
        _update(document_id, status=DocumentStatus.PARSING, progress=0.05, error=None)
        _run_pipeline(document_id, filename, path)

    except AppError as exc:
        # Expected, explainable failures (scanned PDF, corrupt file...).
        logger.info("Ingestion failed for %s: %s", filename, exc.message)
        _update(
            document_id,
            status=DocumentStatus.FAILED,
            progress=0.0,
            error=exc.message,
        )
    except Exception as exc:
        logger.exception("Unexpected ingestion failure for %s", filename)
        _update(
            document_id,
            status=DocumentStatus.FAILED,
            progress=0.0,
            error=f"Could not process this PDF: {exc}",
        )


def _run_pipeline(document_id: str, filename: str, path: Path) -> None:
    if not path.exists():
        raise AppError("The uploaded file is missing from storage.")

    # Parsing occupies 0.05 -> 0.30 of the progress bar. Writing on every page
    # would hammer SQLite on a 300-page book, so updates are throttled to
    # roughly 25 evenly spaced ticks.
    def on_page(done: int, total: int) -> None:
        step = max(total // 25, 1)
        if done % step == 0 or done == total:
            _update(document_id, progress=0.05 + 0.25 * (done / max(total, 1)))

    parsed = parse_pdf(path, on_progress=on_page)
    _update(document_id, progress=0.30, page_count=parsed.page_count)

    chunks = chunk_document(parsed)
    if not chunks:
        raise AppError("No text could be chunked from this PDF.")

    _update(
        document_id,
        status=DocumentStatus.EMBEDDING,
        progress=0.35,
        chunk_count=len(chunks),
    )

    # Re-ingesting the same document replaces its vectors rather than
    # accumulating duplicates alongside them.
    vector_store.delete_document(document_id)

    texts = [chunk.text for chunk in chunks]
    dense: list[list[float]] = []
    sparse: list = []

    for start in range(0, len(texts), EMBED_BATCH):
        batch = texts[start : start + EMBED_BATCH]
        dense.extend(embeddings.embed_documents(batch))
        sparse.extend(embeddings.sparse_documents(batch))

        # Embedding spans 0.35 -> 0.90 of the reported progress.
        done = min(start + EMBED_BATCH, len(texts))
        _update(document_id, progress=0.35 + 0.55 * (done / len(texts)))

    vector_store.upsert_chunks(
        document_id=document_id,
        filename=filename,
        chunks=chunks,
        dense=dense,
        sparse=sparse,
    )

    _update(document_id, status=DocumentStatus.READY, progress=1.0, error=None)
    logger.info(
        "Ingested %s: %d pages, %d chunks", filename, parsed.page_count, len(chunks)
    )
