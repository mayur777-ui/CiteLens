"""Groq chat completions (streaming and one-shot)."""

from __future__ import annotations

import threading
from collections.abc import Iterator

from app.core.config import settings
from app.core.exceptions import ConfigurationError, UpstreamError
from app.core.logging import get_logger

logger = get_logger(__name__)

_client = None
_lock = threading.Lock()


def _get_client():
    global _client
    if not settings.groq_api_key or settings.groq_api_key == "gsk_replace_me":
        raise ConfigurationError(
            "No Groq API key configured. Add GROQ_API_KEY to backend/.env "
            "(get one free at https://console.groq.com/keys), then restart the server."
        )

    with _lock:
        if _client is None:
            from groq import Groq

            _client = Groq(api_key=settings.groq_api_key)
        return _client


def _translate(exc: Exception) -> UpstreamError:
    """Turn SDK errors into something worth showing a user."""
    from groq import (
        APIConnectionError,
        AuthenticationError,
        BadRequestError,
        RateLimitError,
    )

    if isinstance(exc, AuthenticationError):
        return UpstreamError(
            "Groq rejected the API key. Check GROQ_API_KEY in backend/.env.",
            code="invalid_api_key",
        )
    if isinstance(exc, RateLimitError):
        return UpstreamError(
            "Groq rate limit reached. Wait a few seconds and try again.",
            code="rate_limited",
        )
    if isinstance(exc, APIConnectionError):
        return UpstreamError(
            "Could not reach Groq. Check your internet connection.",
            code="connection_error",
        )
    if isinstance(exc, BadRequestError):
        # Usually an over-long prompt.
        return UpstreamError(f"Groq rejected the request: {exc}", code="bad_request")

    logger.exception("Unexpected Groq error")
    return UpstreamError(f"Unexpected error from Groq: {exc}")


def stream_chat(
    messages: list[dict],
    *,
    model: str | None = None,
    temperature: float | None = None,
    max_tokens: int | None = None,
) -> Iterator[str]:
    """Yield answer text incrementally.

    The generator is closed by the caller if the client disconnects, which
    propagates as GeneratorExit and stops us pulling further tokens.
    """
    client = _get_client()
    resolved = settings.resolve_model(model)

    try:
        stream = client.chat.completions.create(
            model=resolved,
            messages=messages,
            temperature=(
                settings.groq_temperature if temperature is None else temperature
            ),
            max_tokens=max_tokens or settings.groq_max_tokens,
            stream=True,
        )
    except Exception as exc:
        raise _translate(exc) from exc

    try:
        for chunk in stream:
            if not chunk.choices:
                continue
            delta = chunk.choices[0].delta
            if delta and delta.content:
                yield delta.content
    except Exception as exc:
        raise _translate(exc) from exc
    finally:
        close = getattr(stream, "close", None)
        if close is not None:
            try:
                close()
            except Exception:
                pass


def complete(
    messages: list[dict], *, model: str | None = None, max_tokens: int = 64
) -> str:
    """Non-streaming completion, used for short utilities like chat titles."""
    client = _get_client()
    try:
        response = client.chat.completions.create(
            model=settings.resolve_model(model),
            messages=messages,
            temperature=0.3,
            max_tokens=max_tokens,
            stream=False,
        )
    except Exception as exc:
        raise _translate(exc) from exc

    return (response.choices[0].message.content or "").strip()
