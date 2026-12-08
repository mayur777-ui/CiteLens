"""Chats, messages, and the streaming answer endpoint."""

from __future__ import annotations

import json
import re
from collections.abc import Iterator

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core.config import settings
from app.core.exceptions import AppError, ConfigurationError, NotFoundError
from app.core.logging import get_logger
from app.db.models import Chat, Citation, Message
from app.db.session import get_session, session_scope
from app.schemas.chat import (
    AskRequest,
    ChatCreate,
    ChatDetail,
    ChatSummary,
    ChatUpdate,
    MessageOut,
)
from app.services import llm, prompts, retriever
from app.services.retriever import RetrievedChunk, retrieve

logger = get_logger(__name__)
router = APIRouter(prefix="/chats", tags=["chats"])

# Small, fast model for the mechanical follow-up rewrite.
CONDENSE_MODEL = "llama-3.1-8b-instant"


def _load(session: Session, chat_id: str) -> Chat:
    chat = session.get(Chat, chat_id)
    if chat is None:
        raise NotFoundError("That chat does not exist.")
    return chat


def _sse(event: str, payload: dict) -> str:
    """Encode one Server-Sent Event.

    `json.dumps` escapes newlines, so the payload can never break the framing.
    """
    return f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


# ---------------------------------------------------------------------------
# CRUD
# ---------------------------------------------------------------------------
@router.post("", response_model=ChatDetail)
def create_chat(
    body: ChatCreate, session: Session = Depends(get_session)
) -> ChatDetail:
    chat = Chat(title=body.title or "New chat", document_ids=body.document_ids or [])
    session.add(chat)
    session.commit()
    session.refresh(chat)
    return ChatDetail.model_validate(chat)


@router.get("", response_model=list[ChatSummary])
def list_chats(session: Session = Depends(get_session)) -> list[ChatSummary]:
    chats = session.scalars(select(Chat).order_by(Chat.updated_at.desc())).all()
    return [ChatSummary.model_validate(c) for c in chats]


@router.get("/{chat_id}", response_model=ChatDetail)
def get_chat(chat_id: str, session: Session = Depends(get_session)) -> ChatDetail:
    chat = session.scalars(
        select(Chat)
        .where(Chat.id == chat_id)
        .options(selectinload(Chat.messages).selectinload(Message.citations))
    ).first()
    if chat is None:
        raise NotFoundError("That chat does not exist.")
    return ChatDetail.model_validate(chat)


@router.patch("/{chat_id}", response_model=ChatSummary)
def update_chat(
    chat_id: str, body: ChatUpdate, session: Session = Depends(get_session)
) -> ChatSummary:
    chat = _load(session, chat_id)
    if body.title is not None:
        chat.title = body.title
    if body.document_ids is not None:
        chat.document_ids = body.document_ids
    session.commit()
    session.refresh(chat)
    return ChatSummary.model_validate(chat)


@router.delete("/{chat_id}", status_code=204)
def delete_chat(chat_id: str, session: Session = Depends(get_session)) -> None:
    session.delete(_load(session, chat_id))
    session.commit()


@router.get("/{chat_id}/messages", response_model=list[MessageOut])
def list_messages(
    chat_id: str, session: Session = Depends(get_session)
) -> list[MessageOut]:
    _load(session, chat_id)
    messages = session.scalars(
        select(Message)
        .where(Message.chat_id == chat_id)
        .order_by(Message.created_at)
        .options(selectinload(Message.citations))
    ).all()
    return [MessageOut.model_validate(m) for m in messages]


# ---------------------------------------------------------------------------
# Streaming answer
# ---------------------------------------------------------------------------
def _citation_payload(chunks: list[RetrievedChunk]) -> list[dict]:
    """Source metadata for the client, numbered to match the prompt."""
    return [
        {
            "number": index,
            "document_id": chunk.document_id,
            "filename": chunk.filename,
            "page": chunk.page,
            "chunk_index": chunk.chunk_index,
            "text": chunk.text,
            "rects": [list(rect) for rect in chunk.rects],
            "score": round(chunk.score, 4),
        }
        for index, chunk in enumerate(chunks, start=1)
    ]


def _persist_answer(
    *,
    chat_id: str,
    content: str,
    model: str,
    mode: str,
    chunks: list[RetrievedChunk],
) -> str | None:
    """Save the assistant message plus its citations. Returns the message id."""
    if not content.strip():
        return None

    with session_scope() as session:
        message = Message(
            chat_id=chat_id,
            role="assistant",
            content=content,
            model=model,
            answer_mode=mode,
        )
        session.add(message)
        session.flush()  # assign message.id before attaching citations

        for number, chunk in enumerate(chunks, start=1):
            session.add(
                Citation(
                    message_id=message.id,
                    number=number,
                    document_id=chunk.document_id,
                    filename=chunk.filename,
                    page=chunk.page,
                    chunk_index=chunk.chunk_index,
                    text=chunk.text,
                    rects=[list(rect) for rect in chunk.rects],
                    score=chunk.score,
                )
            )

        chat = session.get(Chat, chat_id)
        if chat is not None:  # bump ordering in the sidebar
            chat.updated_at = message.created_at

        return message.id


# Words that only mean something given an earlier turn.
_ANAPHORA = re.compile(
    r"\b(it|its|it's|they|them|their|theirs|he|him|his|she|her|hers|"
    r"that|the same|the former|the latter|the above|the previous|"
    r"there|then|instead|as well)\b",
    re.IGNORECASE,
)

# Fragments that continue a previous question rather than starting a new one.
_CONTINUATION = re.compile(
    r"^\s*(and|also|but|so|then|what about|how about|why|why not|"
    r"now|next|ok|okay|yes|no|more|again|continue)\b",
    re.IGNORECASE,
)


def _needs_condensing(question: str) -> bool:
    """True when a question cannot be understood without the conversation.

    Overview questions are excluded even though they look context-dependent:
    "summarise these documents" is already answerable as-is, and rewriting it
    is exactly what used to destroy it.
    """
    if retriever.is_overview_question(question):
        return False
    if _CONTINUATION.match(question) or _ANAPHORA.search(question):
        return True
    return len(question.split()) <= 3  # too terse to stand alone


def _search_query(question: str, history: list[dict]) -> str:
    """Resolve follow-up references before retrieval.

    Uses the fastest model — this is a mechanical rewrite, not reasoning, and it
    sits on the critical path before the first token appears. Any failure falls
    back to the raw question rather than blocking the answer.

    Rewriting is *skipped* unless the question actually depends on earlier turns.
    Condensing a self-contained question is not free: asked to rewrite something
    that needs no rewriting, the model tends to drag entities in from whatever
    was discussed before. In one real chat here, "I uploaded CVs of three
    people, whose is more impressive?" came back as "Compare the CVs of <authors
    of an unrelated paper discussed earlier>", which then retrieved nothing.
    Skipping the call also removes a round-trip from most questions.
    """
    if not history or not _needs_condensing(question):
        return question

    try:
        rewritten = llm.complete(
            prompts.build_condense_prompt(question, history),
            model=CONDENSE_MODEL,
            max_tokens=120,
        )
    except AppError:
        return question

    rewritten = rewritten.strip().strip('"').strip()
    if not rewritten or len(rewritten) > 500:
        return question

    if rewritten.lower() != question.lower():
        logger.info("Condensed %r -> %r", question[:50], rewritten[:70])
    return rewritten


def _maybe_title(chat_id: str, question: str, model: str) -> str | None:
    """Name a chat after its opening question."""
    with session_scope() as session:
        chat = session.get(Chat, chat_id)
        if chat is None or chat.title != "New chat":
            return None

    try:
        title = llm.complete(prompts.build_title_prompt(question), model=model)
    except AppError:
        return None  # a failed title must never break the answer

    title = title.strip().strip('"').strip()
    if not title:
        return None
    title = title[:80]

    with session_scope() as session:
        chat = session.get(Chat, chat_id)
        if chat is not None:
            chat.title = title
    return title


@router.post("/{chat_id}/messages")
def ask(chat_id: str, body: AskRequest, session: Session = Depends(get_session)):
    """Answer a question over the selected documents, streaming the response.

    Event sequence:
        sources -> token* -> [title] -> done
    or  sources -> error -> done   if generation fails midway.
    """
    chat = _load(session, chat_id)
    question = body.question.strip()

    # Fail loudly *before* the stream opens — once SSE headers are sent we can
    # only report errors as events, which is a worse experience.
    if not settings.groq_api_key or settings.groq_api_key == "gsk_replace_me":
        raise ConfigurationError(
            "No Groq API key configured. Add GROQ_API_KEY to backend/.env "
            "(free key at https://console.groq.com/keys), then restart the server."
        )
    try:
        model = settings.resolve_model(body.model)
    except ValueError as exc:
        raise AppError(str(exc)) from exc

    document_ids = body.document_ids if body.document_ids is not None else chat.document_ids
    is_first_message = not chat.messages

    history = [{"role": m.role, "content": m.content} for m in chat.messages]

    session.add(Message(chat_id=chat_id, role="user", content=question))
    session.commit()

    def event_stream() -> Iterator[str]:
        collected: list[str] = []
        chunks: list[RetrievedChunk] = []
        try:
            search_query = _search_query(question, history)
            chunks = retrieve(
                search_query, document_ids=document_ids or None, mode=body.mode
            )
            yield _sse("sources", {"sources": _citation_payload(chunks)})

            messages = prompts.build_messages(
                question=question, chunks=chunks, history=history, mode=body.mode
            )
            for delta in llm.stream_chat(messages, model=model):
                collected.append(delta)
                yield _sse("token", {"text": delta})

        except AppError as exc:
            logger.info("Answer failed: %s", exc.message)
            yield _sse("error", {"code": exc.code, "message": exc.message})
        except Exception as exc:
            logger.exception("Unexpected failure while answering")
            yield _sse(
                "error",
                {"code": "internal_error", "message": f"Something went wrong: {exc}"},
            )
        finally:
            # Runs on client disconnect too, so a partial answer is still saved
            # and the chat history stays consistent.
            answer = "".join(collected)
            message_id = _persist_answer(
                chat_id=chat_id,
                content=answer,
                model=model,
                mode=body.mode,
                # Only cite sources when the model actually had them.
                chunks=chunks if answer else [],
            )

            if answer and is_first_message:
                title = _maybe_title(chat_id, question, model)
                if title:
                    yield _sse("title", {"title": title})

            yield _sse("done", {"message_id": message_id})

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            # Stops nginx (if it is ever put in front) from buffering the stream.
            "X-Accel-Buffering": "no",
        },
    )
