"""Database engine and session management."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import settings
from app.core.logging import get_logger
from app.db.models import Base

logger = get_logger(__name__)

engine = create_engine(
    settings.database_url,
    # FastAPI runs sync endpoints in a worker threadpool, and ingestion runs on
    # its own thread, so connections legitimately cross threads.
    connect_args={"check_same_thread": False},
    future=True,
)


@event.listens_for(engine, "connect")
def _configure_sqlite(dbapi_connection, _record):
    cursor = dbapi_connection.cursor()
    # WAL lets the ingestion thread write while requests read.
    cursor.execute("PRAGMA journal_mode=WAL")
    # ON DELETE CASCADE is off by default in SQLite.
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.close()


SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def _add_missing_columns() -> None:
    """Add nullable columns that exist on the models but not yet in the file.

    `create_all` only ever creates missing *tables*, so a new field on an
    existing model is invisible to it and every query then fails with "no such
    column". This project has no migration tool and the database holds real
    user data, so recreating the schema is not an option.

    Deliberately limited: only nullable columns with no default are added, which
    is the one case that is unambiguously safe to apply to existing rows.
    Anything else is left to a real migration.
    """
    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())

    with engine.begin() as connection:
        for table in Base.metadata.sorted_tables:
            if table.name not in existing_tables:
                continue  # create_all just made it, so it is already current

            present = {column["name"] for column in inspector.get_columns(table.name)}
            for column in table.columns:
                if column.name in present:
                    continue
                if not column.nullable or column.primary_key:
                    logger.warning(
                        "Column %s.%s is missing and cannot be added automatically "
                        "(not nullable) — a migration is needed.",
                        table.name,
                        column.name,
                    )
                    continue

                type_sql = column.type.compile(engine.dialect)
                connection.execute(
                    text(f'ALTER TABLE "{table.name}" ADD COLUMN "{column.name}" {type_sql}')
                )
                logger.info("Added column %s.%s", table.name, column.name)


def init_db() -> None:
    settings.ensure_dirs()
    Base.metadata.create_all(engine)
    _add_missing_columns()
    logger.info("Database ready at %s", settings.db_path)


def get_session() -> Iterator[Session]:
    """FastAPI dependency."""
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


@contextmanager
def session_scope() -> Iterator[Session]:
    """Standalone transactional scope, for background work."""
    session = SessionLocal()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
