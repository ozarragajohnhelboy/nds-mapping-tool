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
        "001_create_file_activity.sql"
    ]
    assert "CREATE TABLE IF NOT EXISTS file_activity" in engine.connection.driver_sql[0]
    executed_sql = "\n".join(sql for sql, _params in engine.connection.executed)
    assert "schema_migrations" not in executed_sql


def test_record_file_activity_normalizes_and_inserts_values(monkeypatch):
    engine = FakeEngine()
    monkeypatch.setattr(database, "get_engine", lambda _url=None: engine)

    row_id = database.record_file_activity(
        filename=" map.kmz ",
        file_type="kmz",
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
        "action": "download",
        "created_by": "Gabriel Test",
    }


def test_record_file_activity_rejects_unknown_action():
    with pytest.raises(ValueError, match="action"):
        database.record_file_activity(
            filename="map.kmz",
            file_type="KMZ",
            action="delete",
            created_by="Gabriel Test",
        )


def test_rejects_non_postgres_database_url():
    with pytest.raises(ValueError, match="PostgreSQL"):
        database.normalize_database_url("sqlite:///mapping_tool.db")
