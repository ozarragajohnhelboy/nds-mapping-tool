"""The JWT gate: no valid token, no API. Mirrors bt-upload-app's contract."""
import pytest
from fastapi.testclient import TestClient

from app import jwt_auth, routes
from app.config import get_settings
from app.main import create_app

from conftest import TEST_JWT_SECRET, auth_header, make_token


@pytest.fixture
def app_client(tmp_path, monkeypatch):
    monkeypatch.setenv("USAGE_LOG_PATH", str(tmp_path / "usage.jsonl"))
    monkeypatch.setenv("JWT_SECRET", TEST_JWT_SECRET)
    # /api/me enriches from AD; no directory in tests.
    monkeypatch.setattr(routes, "lookup_ad_user", lambda _sam: None)
    get_settings.cache_clear()
    yield TestClient(create_app())
    get_settings.cache_clear()


def test_health_stays_open(app_client):
    """Container healthchecks must work before anyone signs in."""
    assert app_client.get("/api/health").status_code == 200


@pytest.mark.parametrize("path", ["/api/config", "/api/me"])
def test_api_requires_a_token(app_client, path):
    response = app_client.get(path)
    assert response.status_code == 401
    assert "Sign-in required" in response.json()["detail"]


def test_generate_requires_a_token(app_client):
    """The gate covers writes too — cancelling the prompt cannot export a KMZ."""
    response = app_client.post("/api/generate", json={"pins": [{"lat": 1, "lon": 1}]})
    assert response.status_code == 401


def test_token_signed_with_another_secret_is_rejected(app_client):
    other_secret = "some-other-app-secret-0123456789a"
    header = {"Authorization": f"Bearer {make_token(secret=other_secret)}"}
    response = app_client.get("/api/config", headers=header)
    assert response.status_code == 401
    assert "Invalid session token" in response.json()["detail"]


def test_malformed_authorization_header_is_rejected(app_client):
    response = app_client.get("/api/config", headers={"Authorization": "NTLM abc"})
    assert response.status_code == 401


def test_valid_token_identifies_the_user(app_client):
    response = app_client.get(
        "/api/me", headers=auth_header(username="nds-26013", name="Gabriel Ayra Reyes")
    )
    assert response.status_code == 200
    body = response.json()
    assert body["authenticated"] is True
    assert body["samAccountName"] == "nds-26013"
    assert body["displayName"] == "Gabriel Ayra Reyes"
    assert body["source"] == "jwt"
    assert response.headers["X-Created-By"] == "Gabriel Ayra Reyes"


def test_display_name_outside_latin1_still_serves_the_request(app_client):
    """A name the latin-1 codec cannot encode used to 500 *every* /api call.

    The X-Created-By label is written after call_next, so the raise landed on a
    request whose route had already run — a user with, say, a Polish name was
    locked out of the whole app by a diagnostic header nobody reads.
    """
    response = app_client.get(
        "/api/me", headers=auth_header(username="nds-31337", name="Łukasz Nowak")
    )
    assert response.status_code == 200
    assert response.json()["displayName"] == "Łukasz Nowak"
    assert response.headers["X-Created-By"] == "%C5%81ukasz Nowak"


def test_external_account_is_signed_in_but_never_looked_up_in_ad(app_client, monkeypatch):
    """External users have no AD entry — the directory must not be consulted."""
    def fail_if_called(_sam):  # pragma: no cover - only runs on regression
        raise AssertionError("AD lookup attempted for an external account")

    monkeypatch.setattr(routes, "lookup_ad_user", fail_if_called)

    response = app_client.get(
        "/api/me",
        headers=auth_header(username="acme.jsmith", name="John Smith", source="external"),
    )
    assert response.status_code == 200
    body = response.json()
    assert body["authenticated"] is True
    assert body["source"] == "external"
    assert body["samAccountName"] is None
    # The activity table still gets a real author for these uploads.
    assert body["createdBy"] == "John Smith"


def test_using_the_api_stamps_an_external_account(app_client, monkeypatch):
    """A browser reusing its JWT never signs in again — the row must still move."""
    seen = []
    monkeypatch.setenv("DATABASE_URL", "postgresql://user:pass@db:5432/mapping_tool")
    get_settings.cache_clear()
    monkeypatch.setattr(jwt_auth, "_last_activity_write", {})
    monkeypatch.setattr(jwt_auth, "record_user_activity", lambda **kwargs: seen.append(kwargs))

    for _ in range(3):
        app_client.get(
            "/api/config",
            headers=auth_header(username="acme.jsmith", name="John Smith", source="external"),
        )

    # Throttled: three requests in a row are one write, not three.
    assert seen == [{"username": "acme.jsmith", "source": "external"}]
    get_settings.cache_clear()


def test_staff_requests_write_nothing(app_client, monkeypatch):
    """app_users is external-only — an AD identity must never reach it."""
    seen = []
    monkeypatch.setenv("DATABASE_URL", "postgresql://user:pass@db:5432/mapping_tool")
    get_settings.cache_clear()
    monkeypatch.setattr(jwt_auth, "_last_activity_write", {})
    monkeypatch.setattr(jwt_auth, "record_user_activity", lambda **kwargs: seen.append(kwargs))

    app_client.get("/api/config", headers=auth_header(username="NDS-26013", name="Gabriel"))

    assert seen == []
    get_settings.cache_clear()


def test_a_failed_activity_write_does_not_break_the_request(app_client, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "postgresql://user:pass@db:5432/mapping_tool")
    get_settings.cache_clear()
    monkeypatch.setattr(jwt_auth, "_last_activity_write", {})

    def explode(**_kwargs):
        raise RuntimeError("database is down")

    monkeypatch.setattr(jwt_auth, "record_user_activity", explode)

    header = auth_header(username="acme.jsmith", source="external")
    assert app_client.get("/api/config", headers=header).status_code == 200
    get_settings.cache_clear()


def test_no_database_means_no_activity_tracking(app_client, monkeypatch):
    """The app still runs — and stays quiet — without DATABASE_URL."""
    called = []
    monkeypatch.setenv("DATABASE_URL", "")
    get_settings.cache_clear()
    monkeypatch.setattr(jwt_auth, "_last_activity_write", {})
    monkeypatch.setattr(jwt_auth, "record_user_activity", lambda **kw: called.append(kw))

    header = auth_header(username="acme.jsmith", source="external")
    assert app_client.get("/api/config", headers=header).status_code == 200
    assert called == []
    get_settings.cache_clear()


def test_jwt_mode_refuses_to_start_without_a_secret(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", "")
    get_settings.cache_clear()
    with pytest.raises(ValueError, match="JWT_SECRET"):
        create_app()
    get_settings.cache_clear()
