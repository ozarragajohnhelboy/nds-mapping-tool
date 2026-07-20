"""The JWT gate: no valid token, no API. Mirrors bt-upload-app's contract."""
import pytest
from fastapi.testclient import TestClient

from app import routes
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


def test_jwt_mode_refuses_to_start_without_a_secret(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", "")
    get_settings.cache_clear()
    with pytest.raises(ValueError, match="JWT_SECRET"):
        create_app()
    get_settings.cache_clear()
