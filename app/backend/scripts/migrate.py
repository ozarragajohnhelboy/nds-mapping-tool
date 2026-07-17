"""Apply pending database migrations.

Run from backend/ with: python scripts/migrate.py
"""

from __future__ import annotations

import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy.engine import make_url  # noqa: E402

from app.config import get_settings  # noqa: E402
from app.database import normalize_database_url, run_migrations, schema_name  # noqa: E402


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


if __name__ == "__main__":
    main()
