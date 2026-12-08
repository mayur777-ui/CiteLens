"""SQLAlchemy models.

SQLite is the system of record for documents, chats and citations. The Qdrant
store is a derived index that can be rebuilt from the PDFs in `storage/uploads`.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def _uuid() -> str:
    return uuid.uuid4().hex


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class AnswerMode:
    """How much freedom the model had when answering.

    Recorded per message so reopening an old chat still shows which answers were
    confined to the documents and which were allowed outside knowledge — that
    distinction is the whole point of the switch, and it would be lost if the
    mode lived only in the UI.
    """

    STRICT = "strict"  # documents only; refuses what they do not cover
    OPEN = "open"  # may add its own knowledge, clearly marked

    ALL = (STRICT, OPEN)


class DocumentStatus:
    """Ingestion lifecycle. Stored as plain strings for easy inspection."""

    QUEUED = "queued"
    PARSING = "parsing"
    EMBEDDING = "embedding"
    READY = "ready"
    FAILED = "failed"


class Document(Base):
    __tablename__ = "documents"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    filename: Mapped[str] = mapped_column(String(512))
    stored_name: Mapped[str] = mapped_column(String(64))
    size_bytes: Mapped[int] = mapped_column(Integer, default=0)

    status: Mapped[str] = mapped_column(
        String(16), default=DocumentStatus.QUEUED, index=True
    )
    # 0.0 -> 1.0, drives the upload progress ring in the UI.
    progress: Mapped[float] = mapped_column(Float, default=0.0)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)

    page_count: Mapped[int] = mapped_column(Integer, default=0)
    chunk_count: Mapped[int] = mapped_column(Integer, default=0)

    created_at: Mapped[datetime] = mapped_column(DateTime, default=_now)

    @property
    def is_ready(self) -> bool:
        return self.status == DocumentStatus.READY


class Chat(Base):
    __tablename__ = "chats"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    title: Mapped[str] = mapped_column(String(256), default="New chat")
    # Documents this chat is scoped to; empty list means "search everything".
    document_ids: Mapped[list] = mapped_column(JSON, default=list)

    created_at: Mapped[datetime] = mapped_column(DateTime, default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=_now, onupdate=_now)

    messages: Mapped[list["Message"]] = relationship(
        back_populates="chat",
        cascade="all, delete-orphan",
        order_by="Message.created_at",
    )


class Message(Base):
    __tablename__ = "messages"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    chat_id: Mapped[str] = mapped_column(
        ForeignKey("chats.id", ondelete="CASCADE"), index=True
    )
    role: Mapped[str] = mapped_column(String(16))  # "user" | "assistant"
    content: Mapped[str] = mapped_column(Text, default="")
    model: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # Null on user messages, and on assistant messages written before the
    # strict/open switch existed.
    answer_mode: Mapped[str | None] = mapped_column(String(16), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=_now)

    chat: Mapped[Chat] = relationship(back_populates="messages")
    citations: Mapped[list["Citation"]] = relationship(
        back_populates="message",
        cascade="all, delete-orphan",
        order_by="Citation.number",
    )


class Citation(Base):
    """A source that backed an assistant message.

    Everything needed to re-render the highlight is denormalised here, so
    reopening an old chat restores working citations even if the underlying
    chunk has since been re-indexed.
    """

    __tablename__ = "citations"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uuid)
    message_id: Mapped[str] = mapped_column(
        ForeignKey("messages.id", ondelete="CASCADE"), index=True
    )

    # The `n` in the `[n]` marker; 1-based, matching the prompt's source list.
    number: Mapped[int] = mapped_column(Integer)

    document_id: Mapped[str] = mapped_column(String(32), index=True)
    filename: Mapped[str] = mapped_column(String(512))
    page: Mapped[int] = mapped_column(Integer)  # 0-based
    chunk_index: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(Text)
    rects: Mapped[list] = mapped_column(JSON, default=list)
    score: Mapped[float] = mapped_column(Float, default=0.0)

    message: Mapped[Message] = relationship(back_populates="citations")


Index("ix_messages_chat_created", Message.chat_id, Message.created_at)
