"""Document library: upload, list, poll, serve, delete."""

from __future__ import annotations

import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.exceptions import NotFoundError
from app.core.logging import get_logger
from app.db.models import Document, DocumentStatus
from app.db.session import get_session
from app.schemas.document import DocumentOut, DocumentStatusOut, UploadResult
from app.services import vector_store
from app.services.ingestion import submit_ingestion

logger = get_logger(__name__)
router = APIRouter(prefix="/documents", tags=["documents"])

PDF_MAGIC = b"%PDF-"
COPY_CHUNK = 1024 * 1024


def _load(session: Session, document_id: str) -> Document:
    document = session.get(Document, document_id)
    if document is None:
        raise NotFoundError("That document does not exist.")
    return document


def _save_upload(upload: UploadFile, destination: Path) -> tuple[int, str | None]:
    """Stream an upload to disk, enforcing type and size.

    Returns (bytes_written, rejection_reason). The file is removed and the
    reason returned rather than raising, so one bad file in a multi-file upload
    does not discard the good ones.
    """
    total = 0
    with destination.open("wb") as sink:
        while True:
            block = upload.file.read(COPY_CHUNK)
            if not block:
                break

            # Validate the real header, not just the filename extension.
            if total == 0 and not block.startswith(PDF_MAGIC):
                sink.close()
                destination.unlink(missing_ok=True)
                return 0, "Not a PDF file."

            total += len(block)
            if total > settings.max_upload_bytes:
                sink.close()
                destination.unlink(missing_ok=True)
                return 0, f"Larger than the {settings.max_upload_mb} MB limit."

            sink.write(block)

    if total == 0:
        destination.unlink(missing_ok=True)
        return 0, "The file is empty."

    return total, None


@router.post("", response_model=UploadResult)
def upload_documents(
    files: list[UploadFile] = File(...),
    session: Session = Depends(get_session),
) -> UploadResult:
    """Accept PDFs and queue them for ingestion."""
    settings.ensure_dirs()
    accepted: list[Document] = []
    rejected: list[dict] = []

    for upload in files:
        name = Path(upload.filename or "document.pdf").name
        stored_name = f"{uuid.uuid4().hex}.pdf"
        destination = settings.uploads_dir / stored_name

        size, reason = _save_upload(upload, destination)
        if reason:
            rejected.append({"filename": name, "reason": reason})
            continue

        document = Document(
            filename=name,
            stored_name=stored_name,
            size_bytes=size,
            status=DocumentStatus.QUEUED,
        )
        session.add(document)
        accepted.append(document)

    session.commit()

    for document in accepted:
        session.refresh(document)
        submit_ingestion(document.id)

    return UploadResult(
        documents=[DocumentOut.model_validate(d) for d in accepted],
        rejected=rejected,
    )


@router.get("", response_model=list[DocumentOut])
def list_documents(session: Session = Depends(get_session)) -> list[DocumentOut]:
    documents = session.scalars(
        select(Document).order_by(Document.created_at.desc())
    ).all()
    return [DocumentOut.model_validate(d) for d in documents]


@router.get("/{document_id}/status", response_model=DocumentStatusOut)
def document_status(
    document_id: str, session: Session = Depends(get_session)
) -> DocumentStatusOut:
    return DocumentStatusOut.model_validate(_load(session, document_id))


@router.get("/{document_id}/file")
def document_file(document_id: str, session: Session = Depends(get_session)):
    """Serve the original PDF for the viewer."""
    document = _load(session, document_id)
    path = settings.uploads_dir / document.stored_name
    if not path.exists():
        raise NotFoundError("The file for this document is missing from storage.")

    return FileResponse(
        path,
        media_type="application/pdf",
        filename=document.filename,
        # `inline` so pdf.js renders it instead of the browser downloading it.
        headers={"Content-Disposition": f'inline; filename="{document.id}.pdf"'},
    )


@router.delete("/{document_id}", status_code=204)
def delete_document(document_id: str, session: Session = Depends(get_session)) -> None:
    """Remove a document, its file, and its vectors."""
    document = _load(session, document_id)

    vector_store.delete_document(document_id)
    (settings.uploads_dir / document.stored_name).unlink(missing_ok=True)

    session.delete(document)
    session.commit()
    logger.info("Deleted document %s (%s)", document_id, document.filename)


@router.post("/{document_id}/reingest", response_model=DocumentStatusOut)
def reingest_document(
    document_id: str, session: Session = Depends(get_session)
) -> DocumentStatusOut:
    """Retry a failed ingestion without re-uploading."""
    document = _load(session, document_id)
    document.status = DocumentStatus.QUEUED
    document.progress = 0.0
    document.error = None
    session.commit()
    session.refresh(document)

    submit_ingestion(document.id)
    return DocumentStatusOut.model_validate(document)
