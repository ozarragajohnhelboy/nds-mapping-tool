"""Legacy AUTH_METHOD=ntlm/proxy identity modes (ported from bt-upload-app).

These modes only *label* activity — the default AUTH_METHOD=jwt gate is what
actually keeps unauthenticated users out; see test_jwt_auth.py. Every test here
sets AUTH_METHOD explicitly, and the LDAP resolver is monkeypatched throughout,
so tests never touch the real Active Directory server.
"""
import base64
import json
import struct

import pytest
from fastapi.testclient import TestClient

from app import ntlm_sso, proxy_auth, routes
from app.config import get_settings
from app.identity import (
    display_name_from_ad_record,
    normalize_sam_account_name,
    remote_user_from_proxy_headers,
)
from app.main import create_app
from app.ntlm_sso import (
    _build_ntlm_type2,
    _extract_username,
    _session_user_from_cookie,
    _sign_session,
)


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("USAGE_LOG_PATH", str(tmp_path / "usage.jsonl"))
    # Host environment must not leak identity/config into the tests.
    # Explicit values override app/.env too; deleting only process variables
    # would still let a developer's local fallback identity leak into tests.
    monkeypatch.setenv("WINDOWS_USER", "")
    monkeypatch.setenv("NTLM_ENABLED", "true")
    monkeypatch.setenv("AUTH_METHOD", "ntlm")
    get_settings.cache_clear()
    yield TestClient(create_app())
    get_settings.cache_clear()


@pytest.fixture
def fake_ldap(monkeypatch):
    monkeypatch.setattr(
        ntlm_sso, "resolve_created_by_display_name", lambda user: "Gabriel Test"
    )
    # Non-/api/me paths use the cache-only variant (no network) — fake it too.
    monkeypatch.setattr(ntlm_sso, "cached_display_name", lambda user: "Gabriel Test")
    monkeypatch.setattr(
        routes,
        "lookup_ad_user",
        lambda user: {
            "email": "gabriel.test@ad.one-nds.net",
            "distinguished_name": "CN=Gabriel Test,OU=Users,DC=ad,DC=one-nds,DC=net",
            "member_of": ["CN=Mapping Users,OU=Groups,DC=ad,DC=one-nds,DC=net"],
        },
    )


def _ntlm_header(token: bytes) -> dict:
    return {"Authorization": "NTLM " + base64.b64encode(token).decode()}


def _type1() -> bytes:
    return b"NTLMSSP\x00" + struct.pack("<I", 1) + b"\x00" * 16


def _type3(username: str) -> bytes:
    """Minimal NTLM Type 3 message with just the UserName SecurityBuffer."""
    payload = username.encode("utf-16-le")
    offset = 64
    token = bytearray(offset)
    token[0:8] = b"NTLMSSP\x00"
    struct.pack_into("<I", token, 8, 3)
    struct.pack_into("<HHI", token, 36, len(payload), len(payload), offset)
    return bytes(token) + payload


# ── Pure helpers ──────────────────────────────────────────────────────────────

@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("nds-26013", "nds-26013"),
        ("AD\\nds-26013", "nds-26013"),
        ("nds-26013@ad.one-nds.net", "nds-26013"),
        ("AD\\nds-26013@ad.one-nds.net", "nds-26013"),
        ("  ", ""),
        ("", ""),
    ],
)
def test_normalize_sam_account_name(raw, expected):
    assert normalize_sam_account_name(raw) == expected


def test_display_name_prefers_display_name():
    record = {"displayName": "Gabriel Ayra Reyes", "cn": "gabriel.ayra", "givenName": "G"}
    assert display_name_from_ad_record(record) == "Gabriel Ayra Reyes"


def test_display_name_falls_back_to_given_plus_surname():
    assert display_name_from_ad_record({"givenName": "Gabriel", "sn": "Ayra"}) == "Gabriel Ayra"


def test_display_name_handles_empty_record():
    assert display_name_from_ad_record(None) is None
    assert display_name_from_ad_record({}) is None


def test_remote_user_from_proxy_headers():
    assert remote_user_from_proxy_headers(x_remote_user="jdoe") == "jdoe"
    assert remote_user_from_proxy_headers(remote_user="AD\\jdoe") == "AD\\jdoe"
    assert remote_user_from_proxy_headers() is None


def test_type2_challenge_shape():
    token = _build_ntlm_type2()
    assert token.startswith(b"NTLMSSP\x00")
    assert struct.unpack_from("<I", token, 8)[0] == 2
    assert len(token) == 48


def test_extract_username_roundtrip():
    assert _extract_username(_type3("nds-26013")) == "nds-26013"


def test_extract_username_rejects_garbage():
    assert _extract_username(b"NTLMSSP\x00" + struct.pack("<I", 3)) is None
    assert _extract_username(b"\x00" * 20) is None


def test_session_cookie_roundtrip_and_tamper():
    value = _sign_session("nds-26013")
    assert _session_user_from_cookie(value) == "nds-26013"
    tampered = value[:-1] + ("0" if value[-1] != "0" else "1")
    assert _session_user_from_cookie(tampered) is None
    assert _session_user_from_cookie(None) is None
    assert _session_user_from_cookie("no-dot-here") is None


# ── Endpoint behaviour ────────────────────────────────────────────────────────

def test_me_challenges_when_anonymous(client):
    response = client.get("/api/me")
    assert response.status_code == 401
    assert response.headers["WWW-Authenticate"] == "NTLM"


def test_me_type1_gets_type2_challenge(client):
    response = client.get("/api/me", headers=_ntlm_header(_type1()))
    assert response.status_code == 401
    value = response.headers["WWW-Authenticate"]
    assert value.startswith("NTLM ")
    challenge = base64.b64decode(value.split(" ", 1)[1])
    assert challenge.startswith(b"NTLMSSP\x00")
    assert struct.unpack_from("<I", challenge, 8)[0] == 2


def test_me_type3_signs_in_and_sets_session_cookie(client, fake_ldap):
    response = client.get("/api/me", headers=_ntlm_header(_type3("AD\\nds-26013")))
    assert response.status_code == 200
    assert response.json() == {
        "authenticated": True,
        "displayName": "Gabriel Test",
        "createdBy": "Gabriel Test",
        "samAccountName": "nds-26013",
        "remoteUser": "AD\\nds-26013",
        "source": "ntlm",
        "email": "gabriel.test@ad.one-nds.net",
        "distinguishedName": "CN=Gabriel Test,OU=Users,DC=ad,DC=one-nds,DC=net",
        "memberOf": ["CN=Mapping Users,OU=Groups,DC=ad,DC=one-nds,DC=net"],
    }
    assert "mt_user_session" in response.cookies

    # The cookie alone identifies the user afterwards — no re-handshake.
    follow = client.get("/api/me")
    assert follow.status_code == 200
    assert follow.json()["source"] == "session"
    assert follow.json()["displayName"] == "Gabriel Test"


def test_me_probe_uses_windows_user_fallback(tmp_path, monkeypatch):
    monkeypatch.setenv("USAGE_LOG_PATH", str(tmp_path / "usage.jsonl"))
    monkeypatch.setenv("WINDOWS_USER", "nds-26013")
    monkeypatch.setenv("AUTH_METHOD", "ntlm")
    get_settings.cache_clear()
    # LDAP down/miss → no display name; the account name still comes through.
    monkeypatch.setattr(ntlm_sso, "resolve_created_by_display_name", lambda user: None)
    monkeypatch.setattr(routes, "lookup_ad_user", lambda user: None)
    try:
        client = TestClient(create_app())
        response = client.get("/api/me?challenge=0")
        assert response.status_code == 200
        body = response.json()
        assert body["authenticated"] is True
        assert body["samAccountName"] == "nds-26013"
        assert body["displayName"] is None
        assert body["source"] == "fallback"
    finally:
        get_settings.cache_clear()


def test_me_probe_anonymous_is_a_clean_200(client):
    response = client.get("/api/me?challenge=0")
    assert response.status_code == 200
    body = response.json()
    assert body["authenticated"] is False
    assert body["displayName"] is None


def test_legacy_ntlm_mode_leaves_other_endpoints_open(client):
    assert client.get("/api/config").status_code == 200
    assert client.get("/api/health").status_code == 200


def test_usage_is_stamped_with_detected_user(tmp_path, monkeypatch, fake_ldap):
    log = tmp_path / "usage.jsonl"
    monkeypatch.setenv("USAGE_LOG_PATH", str(log))
    monkeypatch.setenv("AUTH_METHOD", "ntlm")
    get_settings.cache_clear()
    try:
        client = TestClient(create_app())
        client.get("/api/me", headers=_ntlm_header(_type3("nds-26013")))  # sets cookie
        response = client.post("/api/usage", json={"name": "Banner Name"})
        assert response.json() == {"ok": True}
        record = json.loads(log.read_text(encoding="utf-8").strip().splitlines()[-1])
        assert record["name"] == "Banner Name"
        assert record["user"] == "Gabriel Test"
        assert record["samAccountName"] == "nds-26013"
        assert record["remoteUser"] == "nds-26013"
    finally:
        get_settings.cache_clear()


def test_usage_without_identity_has_no_user_field(client, tmp_path):
    response = client.post("/api/usage", json={"name": "Someone"})
    assert response.json() == {"ok": True}
    record = json.loads((tmp_path / "usage.jsonl").read_text(encoding="utf-8").strip())
    assert record["name"] == "Someone"
    assert "user" not in record


# ── BT Upload-compatible production proxy mode ───────────────────────────────────

def _proxy_client(monkeypatch, *, windows_user: str = "") -> TestClient:
    monkeypatch.setenv("AUTH_METHOD", "proxy")
    monkeypatch.setenv("WINDOWS_USER", windows_user)
    get_settings.cache_clear()
    return TestClient(create_app())


def test_proxy_mode_requires_apache_identity(monkeypatch):
    client = _proxy_client(monkeypatch)
    try:
        assert client.get("/api/health").status_code == 200
        response = client.get("/api/config")
        assert response.status_code == 401
        assert "Kerberos/GSSAPI" in response.json()["detail"]
    finally:
        get_settings.cache_clear()


def test_proxy_mode_resolves_country_user_upn(monkeypatch):
    monkeypatch.setattr(
        proxy_auth,
        "resolve_created_by_display_name",
        lambda user: "Alex International",
    )
    monkeypatch.setattr(
        routes,
        "lookup_ad_user",
        lambda user: {
            "email": "alex.international@ad.one-nds.net",
            "distinguished_name": "CN=Alex International,OU=Germany,DC=ad,DC=one-nds,DC=net",
            "member_of": [],
        },
    )
    client = _proxy_client(monkeypatch)
    try:
        response = client.get(
            "/api/me",
            headers={"X-Remote-User": "alex.de@ad.one-nds.net"},
        )
        assert response.status_code == 200
        assert response.json() == {
            "authenticated": True,
            "displayName": "Alex International",
            "createdBy": "Alex International",
            "samAccountName": "alex.de",
            "remoteUser": "alex.de@ad.one-nds.net",
            "source": "proxy",
            "email": "alex.international@ad.one-nds.net",
            "distinguishedName": "CN=Alex International,OU=Germany,DC=ad,DC=one-nds,DC=net",
            "memberOf": [],
        }
        assert response.headers["X-Created-By"] == "Alex International"
        assert response.headers["X-Request-ID"]
    finally:
        get_settings.cache_clear()


def test_proxy_mode_uses_windows_user_for_local_development(monkeypatch):
    monkeypatch.setattr(
        proxy_auth,
        "resolve_created_by_display_name",
        lambda user: "Local Developer",
    )
    monkeypatch.setattr(routes, "lookup_ad_user", lambda user: None)
    client = _proxy_client(monkeypatch, windows_user="AD\\local.dev")
    try:
        body = client.get("/api/me").json()
        assert body["samAccountName"] == "local.dev"
        assert body["displayName"] == "Local Developer"
        assert body["source"] == "fallback"
    finally:
        get_settings.cache_clear()
