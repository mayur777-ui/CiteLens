"""Document API schemas."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class DocumentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    filename: str
    size_bytes: int
    status: str
    progress: float
    error: str | None = None
    page_count: int
    chunk_count: int
    created_at: datetime


class DocumentStatusOut(BaseModel):
    """Lightweight payload for the ingestion progress poll."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    status: str
    progress: float
    error: str | None = None
    page_count: int
    chunk_count: int


class UploadResult(BaseModel):
    documents: list[DocumentOut] = Field(default_factory=list)
    # Files rejected up front (wrong type, too large) with the reason why.
    rejected: list[dict] = Field(default_factory=list)
