"""Chat API schemas."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class CitationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    number: int
    document_id: str
    filename: str
    page: int  # 0-based
    chunk_index: int
    text: str
    # Normalised [x0, top, x1, bottom], each 0..1 relative to the page box.
    rects: list[list[float]] = Field(default_factory=list)
    score: float


class MessageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    role: str
    content: str
    model: str | None = None
    # "strict" | "open" on assistant messages; null on user messages and on
    # answers written before the switch existed.
    answer_mode: str | None = None
    created_at: datetime
    citations: list[CitationOut] = Field(default_factory=list)


class ChatSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    document_ids: list[str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class ChatDetail(ChatSummary):
    messages: list[MessageOut] = Field(default_factory=list)


class ChatCreate(BaseModel):
    title: str | None = None
    document_ids: list[str] = Field(default_factory=list)


class ChatUpdate(BaseModel):
    title: str | None = None
    document_ids: list[str] | None = None


class AskRequest(BaseModel):
    question: str = Field(min_length=1, max_length=4000)
    # Overrides the chat's stored selection for this turn when provided.
    document_ids: list[str] | None = None
    model: str | None = None
    # "strict" confines the answer to the documents; "open" also allows the
    # model's own knowledge, labelled as such. Defaults to strict so the
    # grounded behaviour is never lost by omission.
    mode: Literal["strict", "open"] = "strict"
