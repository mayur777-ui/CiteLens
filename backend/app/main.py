"""FastAPI application factory."""

from __future__ import annotations

import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes import chats, documents, health
from app.core.config import settings
from app.core.exceptions import AppError
from app.core.logging import configure_logging, get_logger
from app.db.session import init_db
from app.services import embeddings, vector_store

configure_logging(settings.log_level)
logger = get_logger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings.ensure_dirs()
    init_db()

    if not settings.groq_api_key or settings.groq_api_key == "gsk_replace_me":
        logger.warning(
            "GROQ_API_KEY is not set. Copy backend/.env.example to backend/.env "
            "and add your key, or chat requests will fail."
        )

    # First run downloads ~150 MB of ONNX models. Do it off the event loop so
    # the server starts serving immediately; requests that need a model will
    # block on the same lock until it is ready.
    threading.Thread(target=embeddings.warm, name="warm-embeddings", daemon=True).start()

    logger.info("Backend ready — storage at %s", settings.storage_dir)
    yield

    vector_store.close()


def create_app() -> FastAPI:
    app = FastAPI(
        title="RAG PDF Chatbot API",
        version="0.1.0",
        description="Chat with PDF documents, with citations that link back to "
        "the exact passage in the source file.",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(AppError)
    async def _app_error_handler(_: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"code": exc.code, "message": exc.message}},
        )

    app.include_router(health.router, prefix="/api")
    app.include_router(documents.router, prefix="/api")
    app.include_router(chats.router, prefix="/api")

    return app


app = create_app()
