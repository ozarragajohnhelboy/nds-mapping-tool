"""Apply pending database migrations.

Run from backend/ with: python scripts/migrate.py
"""

from __future__ import annotations

import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import text  # noqa: E402
from sqlalchemy.engine import make_url  # noqa: E402

from app.config import get_settings  # noqa: E402
from app.database import (  # noqa: E402
    get_engine,
    normalize_database_url,
    run_migrations,
    schema_name,
)


def _app_user_summary() -> str:
    """Who the app knows: staff rows appear on sign-in, external ones by hand.

    Printed because the external rows are added by hand: seeing the count right
    after a migration is the quickest confirmation that the table is there and
    that the accounts you added landed in the schema the app actually reads.
    """
    try:
        with get_engine().connect() as connection:
            internal, external = connection.execute(
                text(
                    "SELECT count(*) FILTER (WHERE source = 'internal'), "
                    "       count(*) FILTER (WHERE source = 'external') "
                    "FROM app_users"
                )
            ).one()
    except Exception as exc:  # noqa: BLE001 — diagnostics only, never fatal
        return f"app_users: unavailable ({exc.__class__.__name__})"
    return f"app_users: {internal} staff seen, {external} external account(s)"


def main() -> None:
    applied = run_migrations()
    url = make_url(normalize_database_url(get_settings().database_url))
    print(
        f"Database: {url.host}:{url.port}/{url.database} "
        f"(user={url.username}, schema={schema_name()})"
    )
    if applied:
        print(f"Applied: {', '.join(applied)}")
    else:
        print("Database is already up to date.")
    print(_app_user_summary())


if __name__ == "__main__":
    main()
