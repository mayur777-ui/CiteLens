"""Application settings, loaded from `backend/.env`."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

# backend/app/core/config.py -> backend/
BACKEND_DIR = Path(__file__).resolve().parents[2]
STORAGE_DIR = BACKEND_DIR / "storage"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # --- Groq -------------------------------------------------------------
    groq_api_key: str = Field(default="", alias="GROQ_API_KEY")
    groq_model: str = Field(default="llama-3.3-70b-versatile", alias="GROQ_MODEL")
    groq_temperature: float = Field(default=0.2, alias="GROQ_TEMPERATURE")
    groq_max_tokens: int = Field(default=2048, alias="GROQ_MAX_TOKENS")

    # Models the UI is allowed to switch between. Anything else is rejected so a
    # crafted request cannot bill an arbitrary model.
    allowed_models: tuple[str, ...] = (
        "llama-3.3-70b-versatile",
        "openai/gpt-oss-120b",
        "llama-3.1-8b-instant",
    )

    # --- Retrieval --------------------------------------------------------
    dense_model: str = Field(default="BAAI/bge-small-en-v1.5", alias="DENSE_MODEL")
    sparse_model: str = Field(default="Qdrant/bm25", alias="SPARSE_MODEL")
    rerank_model: str = Field(
        default="Xenova/ms-marco-MiniLM-L-6-v2", alias="RERANK_MODEL"
    )
    retrieval_candidates: int = Field(default=25, alias="RETRIEVAL_CANDIDATES")
    retrieval_top_k: int = Field(default=6, alias="RETRIEVAL_TOP_K")
    relevance_floor: float = Field(default=-4.0, alias="RELEVANCE_FLOOR")
    # Open mode may add its own knowledge, so weak context is an opportunity
    # rather than a hazard: a loosely related passage lets it ground part of the
    # answer instead of none. The strict floor exists to force "I don't know",
    # which is precisely the behaviour open mode is meant to relax.
    open_relevance_floor: float = Field(default=-9.0, alias="OPEN_RELEVANCE_FLOOR")
    # Overview questions ("summarise these") need breadth, not precision, so they
    # get a bigger budget spread across every selected document.
    overview_top_k: int = Field(default=12, alias="OVERVIEW_TOP_K")

    # --- Chunking ---------------------------------------------------------
    chunk_size: int = Field(default=1000, alias="CHUNK_SIZE")
    chunk_overlap: int = Field(default=150, alias="CHUNK_OVERLAP")

    # --- Server -----------------------------------------------------------
    # `NoDecode` stops pydantic-settings from trying to JSON-parse this value,
    # so the plain `a,b,c` form in .env reaches the validator below.
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default=["http://localhost:3000", "http://127.0.0.1:3000"],
        alias="CORS_ORIGINS",
    )
    max_upload_mb: int = Field(default=50, alias="MAX_UPLOAD_MB")
    log_level: str = Field(default="INFO", alias="LOG_LEVEL")

    # --- Derived paths ----------------------------------------------------
    @property
    def storage_dir(self) -> Path:
        return STORAGE_DIR

    @property
    def uploads_dir(self) -> Path:
        return STORAGE_DIR / "uploads"

    @property
    def qdrant_dir(self) -> Path:
        return STORAGE_DIR / "qdrant"

    @property
    def models_dir(self) -> Path:
        """ONNX model cache.

        Pinned here deliberately: fastembed otherwise caches into %TEMP%, which
        Windows cleans up, forcing a ~150 MB re-download at random.
        """
        return STORAGE_DIR / "models"

    @property
    def db_path(self) -> Path:
        return STORAGE_DIR / "app.db"

    @property
    def database_url(self) -> str:
        return f"sqlite:///{self.db_path.as_posix()}"

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, v: object) -> object:
        """Accept `a,b,c` from the .env file as well as a real list."""
        if isinstance(v, str):
            return [origin.strip() for origin in v.split(",") if origin.strip()]
        return v

    def ensure_dirs(self) -> None:
        for path in (
            self.storage_dir,
            self.uploads_dir,
            self.qdrant_dir,
            self.models_dir,
        ):
            path.mkdir(parents=True, exist_ok=True)

    def resolve_model(self, requested: str | None) -> str:
        """Pick a model, refusing anything not on the allow-list."""
        if not requested:
            return self.groq_model
        if requested not in self.allowed_models:
            raise ValueError(f"Unsupported model: {requested}")
        return requested


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    settings.ensure_dirs()
    return settings


settings = get_settings()
