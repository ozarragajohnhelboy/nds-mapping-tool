from contextlib import AbstractContextManager

import pytest

from app import database


class FakeResult:
    def __init__(self, *, value=1, values=()):
        self.value = value
        self.values = values

    def scalar_one(self):
        return self.value

    def scalars(self):
        return iter(self.values)


class FakeConnection:
    def __init__(self):
        self.applied = set()
        self.executed = []
        self.driver_sql = []

    def execute(self, statement, params=None):
        sql = str(statement)
        self.executed.append((sql, params))
        if "INSERT INTO file_activity" in sql:
            return FakeResult(value=42)
        return FakeResult()

    def exec_driver_sql(self, sql):
        self.driver_sql.append(sql)


class FakeBegin(AbstractContextManager):
    def __init__(self, connection):
        self.connection = connection

    def __enter__(self):
        return self.connection

    def __exit__(self, exc_type, exc, traceback):
        return False


class FakeEngine:
    def __init__(self):
        self.connection = FakeConnection()

    def begin(self):
        return FakeBegin(self.connection)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (
            "postgresql://user:pass@localhost:5433/mapping_tool",
            "postgresql+psycopg2://user:pass@localhost:5433/mapping_tool",
        ),
        (
            "postgres://user:pass@localhost:5433/mapping_tool",
            "postgresql+psycopg2://user:pass@localhost:5433/mapping_tool",
        ),
        (
            "postgresql+psycopg2://user:pass@localhost:5433/mapping_tool",
            "postgresql+psycopg2://user:pass@localhost:5433/mapping_tool",
        ),
    ],
)
def test_normalize_database_url_matches_bt_upload_convention(raw, expected):
    assert database.normalize_database_url(raw) == expected


def test_migration_runner_uses_only_idempotent_sql(monkeypatch):
    engine = FakeEngine()
    monkeypatch.setattr(database, "get_engine", lambda _url=None: engine)

    assert database.run_migrations("postgresql://unused") == [
        "001_create_file_activity.sql",
        "002_add_file_base64.sql",
        "003_create_app_users.sql",
    ]
    assert "CREATE TABLE IF NOT EXISTS file_activity" in engine.connection.driver_sql[0]
    assert "file_base64 TEXT" in engine.connection.driver_sql[0]
    assert "ADD COLUMN IF NOT EXISTS file_base64" in engine.connection.driver_sql[1]
    # The one-time column reorder must be guarded so re-runs are no-ops.
    assert "IF base64_position = 4 THEN" in engine.connection.driver_sql[1]
    assert "CREATE TABLE IF NOT EXISTS app_users" in engine.connection.driver_sql[2]
    # pgcrypto is a convenience for hand-written INSERTs, not a hard requirement:
    # a server that forbids CREATE EXTENSION must still get the table.
    assert "EXCEPTION" in engine.connection.driver_sql[2]
    executed_sql = "\n".join(sql for sql, _params in engine.connection.executed)
    assert "schema_migrations" not in executed_sql


def test_record_user_activity_upserts_a_staff_row(monkeypatch):
    engine = FakeEngine()
    monkeypatch.setattr(database, "get_engine", lambda _url=None: engine)

    database.record_user_activity(username="NDS-26013", display_name="Gabriel Ayra Reyes")

    sql, params = engine.connection.executed[-1]
    assert "INSERT INTO app_users" in sql
    assert "ON CONFLICT (username) DO UPDATE" in sql
    # A hand-made external account must not be rewritten by a staff sign-in.
    assert "WHERE app_users.source = 'internal'" in sql
    assert params == {"username": "nds-26013", "display_name": "Gabriel Ayra Reyes"}


def test_record_user_activity_only_stamps_external_accounts(monkeypatch):
    """External rows carry a password we cannot reproduce — never re-insert them."""
    engine = FakeEngine()
    monkeypatch.setattr(database, "get_engine", lambda _url=None: engine)

    database.record_user_activity(
        username="acme.jsmith", display_name="John Smith", source="external"
    )

    sql, params = engine.connection.executed[-1]
    assert sql.strip().startswith("UPDATE app_users SET last_login_at")
    assert params == {"username": "acme.jsmith"}


def test_record_user_activity_ignores_an_empty_username(monkeypatch):
    engine = FakeEngine()
    monkeypatch.setattr(database, "get_engine", lambda _url=None: engine)

    database.record_user_activity(username="  ", display_name="Nobody")

    assert engine.connection.executed == []


def test_record_file_activity_normalizes_and_inserts_values(monkeypatch):
    engine = FakeEngine()
    monkeypatch.setattr(database, "get_engine", lambda _url=None: engine)

    row_id = database.record_file_activity(
        filename=" map.kmz ",
        file_type="kmz",
        file_base64="bWFwLWJ5dGVz",
        action="DOWNLOAD",
        created_by="Gabriel Test",
    )

    assert row_id == 42
    insert = next(
        params
        for sql, params in engine.connection.executed
        if "INSERT INTO file_activity" in sql
    )
    assert insert == {
        "filename": "map.kmz",
        "file_type": "KMZ",
        "file_base64": "bWFwLWJ5dGVz",
        "action": "download",
        "created_by": "Gabriel Test",
    }


def test_record_file_activity_stores_null_when_content_disabled(monkeypatch):
    engine = FakeEngine()
    monkeypatch.setattr(database, "get_engine", lambda _url=None: engine)

    database.record_file_activity(
        filename="map.kmz",
        file_type="KMZ",
        file_base64=None,
        action="upload",
        created_by="Gabriel Test",
    )

    insert = next(
        params
        for sql, params in engine.connection.executed
        if "INSERT INTO file_activity" in sql
    )
    assert insert["file_base64"] is None


def test_record_file_activity_rejects_unknown_action():
    with pytest.raises(ValueError, match="action"):
        database.record_file_activity(
            filename="map.kmz",
            file_type="KMZ",
            file_base64="bWFwLWJ5dGVz",
            action="delete",
            created_by="Gabriel Test",
        )


def test_rejects_non_postgres_database_url():
    with pytest.raises(ValueError, match="PostgreSQL"):
        database.normalize_database_url("sqlite:///mapping_tool.db")
