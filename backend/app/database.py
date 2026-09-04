"""PostgreSQL persistence: upload/download activity, and each person's My Places.

The engine setup follows bt-upload-app's SQLAlchemy + psycopg2 convention so
the same DATABASE_URL format works locally and in a future deployment.
"""

from __future__ import annotations

import json
import re
import threading
from functools import lru_cache
from pathlib import Path

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine

from .config import get_settings

_MIGRATIONS_DIR = Path(__file__).with_name("migrations")
_migration_lock = threading.Lock()
_SCHEMA_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def normalize_database_url(url: str) -> str:
    """Normalize common PostgreSQL URLs to bt-upload-app's psycopg2 URL."""
    value = url.strip()
    if value.startswith("postgres://"):
        return "postgresql+psycopg2://" + value[len("postgres://"):]
    if value.startswith("postgresql://"):
        return "postgresql+psycopg2://" + value[len("postgresql://"):]
    if value.startswith("postgresql+psycopg2://"):
        return value
    raise ValueError("DATABASE_URL must be a PostgreSQL URL.")


def schema_name() -> str:
    schema = (get_settings().db_schema or "public").strip() or "public"
    if not _SCHEMA_RE.fullmatch(schema):
        raise ValueError("DB_SCHEMA must be a valid PostgreSQL identifier.")
    return schema


@lru_cache(maxsize=8)
def _engine_for_url(database_url: str, schema: str) -> Engine:
    return create_engine(
        database_url,
        future=True,
        pool_pre_ping=True,
        connect_args={
            "connect_timeout": 10,
            "client_encoding": "utf8",
            "options": f"-csearch_path={schema}",
        },
        pool_size=5,
        max_overflow=5,
        pool_timeout=30,
    )


def get_engine(database_url: str | None = None) -> Engine:
    configured = database_url or get_settings().database_url or ""
    if not configured.strip():
        raise ValueError("DATABASE_URL is required.")
    return _engine_for_url(normalize_database_url(configured), schema_name())


def run_migrations(database_url: str | None = None) -> list[str]:
    """Run idempotent PostgreSQL migrations and return executed names."""
    executed: list[str] = []
    schema = schema_name()
    quoted_schema = f'"{schema}"'
    engine = get_engine(database_url)

    with _migration_lock, engine.begin() as connection:
        # schema is validated by schema_name(); values use bound params elsewhere.
        connection.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                f"CREATE SCHEMA IF NOT EXISTS {quoted_schema}"
            )
        )
        connection.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                f"SET LOCAL search_path TO {quoted_schema}"
            )
        )
        connection.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                "SELECT pg_advisory_xact_lock(hashtext(:lock_name))"
            ),
            {"lock_name": f"mapping_tool:{schema}:migrations"},
        )
        for migration in sorted(_MIGRATIONS_DIR.glob("*.sql")):
            connection.exec_driver_sql(migration.read_text(encoding="utf-8"))
            executed.append(migration.name)
    return executed


def record_user_activity(
    *,
    username: str,
    source: str = "internal",
    database_url: str | None = None,
) -> None:
    """Keep an external account's `last_login_at` current while it is in use.

    The auth-server stamps the row at sign-in, but a browser that still holds a
    valid JWT never signs in again — it just starts using the API. This covers
    that case, so the timestamp reflects *use* rather than only the sign-in.

    Staff are not recorded: `app_users` holds external accounts only, and AD is
    the authority on staff identity. Callers may pass an internal user freely —
    it is a no-op — so no route has to remember the rule.
    """
    if source != "external":
        return
    login = (username or "").strip().lower()
    if not login:
        return

    engine = get_engine(database_url)
    with engine.begin() as connection:
        # The account already exists — only the timestamp is news, and we have
        # no password to satisfy the "external rows need one" check on insert.
        connection.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                "UPDATE app_users SET last_login_at = now() "
                "WHERE username = :username AND source = 'external'"
            ),
            {"username": login},
        )


def record_file_activity(
    *,
    filename: str,
    file_type: str,
    file_base64: str | None,
    action: str,
    created_by: str,
    database_url: str | None = None,
) -> int:
    """Insert one successful upload or download and return its row ID.

    file_base64 is NULL when content storage is disabled (STORE_FILE_BASE64).
    """
    clean_filename = filename.strip()
    clean_file_type = file_type.strip().upper()
    clean_action = action.strip().lower()
    clean_created_by = created_by.strip() or "Anonymous"

    if not clean_filename:
        raise ValueError("filename is required")
    if not clean_file_type:
        raise ValueError("file_type is required")
    if clean_action not in {"upload", "download"}:
        raise ValueError("action must be 'upload' or 'download'")

    engine = get_engine(database_url)
    with engine.begin() as connection:
        row_id = connection.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                """
                INSERT INTO file_activity
                    (filename, file_type, file_base64, action, created_by)
                VALUES
                    (:filename, :file_type, :file_base64, :action, :created_by)
                RETURNING id
                """
            ),
            {
                "filename": clean_filename,
                "file_type": clean_file_type,
                "file_base64": file_base64,
                "action": clean_action,
                "created_by": clean_created_by,
            },
        ).scalar_one()
    return int(row_id)


def load_my_places(
    *,
    username: str,
    database_url: str | None = None,
) -> dict | None:
    """This person's saved document, or None when they have never saved one.

    None and an empty document are different answers and are kept that way: the
    first means "you have nothing here", which is a fresh start, and the second
    means "you cleared your map", which has to survive a sign-out or clearing it
    would be undone by the next sign-in.
    """
    login = (username or "").strip().lower()
    if not login:
        return None

    engine = get_engine(database_url)
    with engine.begin() as connection:
        row = connection.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                "SELECT document FROM my_places WHERE username = :username"
            ),
            {"username": login},
        ).scalar_one_or_none()
    return row


def save_my_places(
    *,
    username: str,
    document: dict,
    database_url: str | None = None,
) -> None:
    """Write this person's document, replacing whatever was there.

    An upsert rather than an insert-or-update pair: one person has one row, the
    browser saves the whole thing after every edit, and last write wins is the
    correct rule when the only writer is the person themselves. Two tabs open on
    the same account will overwrite each other, which is the same bargain Google
    Earth makes with two windows over one myplaces.kml.
    """
    login = (username or "").strip().lower()
    if not login:
        raise ValueError("username is required")

    engine = get_engine(database_url)
    with engine.begin() as connection:
        connection.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                """
                INSERT INTO my_places (username, document, updated_at)
                VALUES (:username, CAST(:document AS JSONB), now())
                ON CONFLICT (username) DO UPDATE
                    SET document = EXCLUDED.document,
                        updated_at = now()
                """
            ),
            {"username": login, "document": json.dumps(document)},
        )


def clear_my_places(
    *,
    username: str,
    database_url: str | None = None,
) -> None:
    """Forget this person's document entirely — back to a fresh start."""
    login = (username or "").strip().lower()
    if not login:
        return

    engine = get_engine(database_url)
    with engine.begin() as connection:
        connection.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                "DELETE FROM my_places WHERE username = :username"
            ),
            {"username": login},
        )
