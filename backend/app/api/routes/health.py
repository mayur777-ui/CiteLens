"""Liveness and configuration-sanity endpoints."""

from __future__ import annotations

from fastapi import APIRouter

from app.core.config import settings
from app.services import embeddings

router = APIRouter(tags=["health"])


@router.get("/health")
def health() -> dict:
    """Cheap liveness probe plus a hint about setup mistakes.

    `groq_key_configured` lets the frontend show a precise "add your API key"
    message instead of failing mysteriously on the first question.
    """
    return {
        "status": "ok",
        "groq_key_configured": bool(settings.groq_api_key)
        and settings.groq_api_key != "gsk_replace_me",
        "model": settings.groq_model,
        "available_models": list(settings.allowed_models),
        "embeddings_ready": embeddings.is_warm(),
    }
