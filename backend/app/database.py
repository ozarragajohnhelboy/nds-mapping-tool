"""PostgreSQL persistence for file upload/download activity.

The engine setup follows bt-upload-app's SQLAlchemy + psycopg2 convention so
the same DATABASE_URL format works locally and in a future deployment.
"""

from __future__ import annotations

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
    display_name: str,
    source: str = "internal",
    database_url: str | None = None,
) -> None:
    """Note that this person is using the app, in `app_users`.

    The auth-server writes a row when someone signs in, but a browser that still
    holds a valid JWT never signs in again — it just starts using the API. That
    is exactly the case this covers, so the table tracks *use* rather than only
    the sign-in event.

    A row that came from a hand-made external account is left alone (`WHERE
    source = 'internal'`): its display name and password belong to whoever
    created it, not to an AD account that happens to share the name.
    """
    login = (username or "").strip().lower()
    if not login:
        return
    name = (display_name or "").strip() or login
    kind = "external" if source == "external" else "internal"

    engine = get_engine(database_url)
    with engine.begin() as connection:
        if kind == "external":
            # The account already exists — only the timestamp is news, and we
            # have no password to satisfy the "external rows need one" check.
            connection.execute(
                text(  # nosemgrep: avoid-sqlalchemy-text
                    "UPDATE app_users SET last_login_at = now() WHERE username = :username"
                ),
                {"username": login},
            )
            return
        connection.execute(
            text(  # nosemgrep: avoid-sqlalchemy-text
                """
                INSERT INTO app_users (username, display_name, source, last_login_at)
                     VALUES (:username, :display_name, 'internal', now())
                ON CONFLICT (username) DO UPDATE
                        SET display_name  = EXCLUDED.display_name,
                            last_login_at = EXCLUDED.last_login_at
                      WHERE app_users.source = 'internal'
                """
            ),
            {"username": login, "display_name": name},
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
