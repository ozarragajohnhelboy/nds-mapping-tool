"""Application settings, loaded from environment variables / .env file.

For local development a single `.env` at the project root is picked up via the
"../.env" entry below (the backend runs with `backend/` as its CWD).
In Docker, docker-compose injects the same variables through `env_file`.
"""
from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

APP_VERSION = "5.0"


def resolve_gcp_credentials_path(
    *,
    gcs_key_file: str = "",
    gcs_key_file_host_path: str = "",
) -> str:
    """Return the first existing service-account JSON path."""
    candidates = [
        (gcs_key_file or "").strip(),
        (gcs_key_file_host_path or "").strip(),
        (os.environ.get("GOOGLE_APPLICATION_CREDENTIALS") or "").strip(),
        (os.environ.get("GCS_KEY_FILE_HOST_PATH") or "").strip(),
    ]
    seen: set[str] = set()
    for path in candidates:
        if not path or path in seen:
            continue
        seen.add(path)
        if Path(path).is_file():
            return path
    return ""


def _fetch_secret(secret_name: str, key_file: str) -> str:
    """Fetch a secret value from Google Secret Manager."""
    from google.cloud import secretmanager
    from google.oauth2 import service_account

    if key_file:
        creds = service_account.Credentials.from_service_account_file(
            key_file,
            scopes=["https://www.googleapis.com/auth/cloud-platform"],
        )
        client = secretmanager.SecretManagerServiceClient(credentials=creds)
    else:
        client = secretmanager.SecretManagerServiceClient()

    response = client.access_secret_version(name=secret_name)
    return response.payload.data.decode("utf-8").strip()


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Google Maps JavaScript API key (Maps JavaScript API + Places API enabled).
    # Served to the frontend via GET /api/config.
    google_maps_api_key: str = ""

    # Comma-separated list of allowed CORS origins (dev servers, deployed hosts).
    cors_origins: str = (
        "http://localhost:5173,http://localhost:8080,http://localhost:3000"
    )

    # PostgreSQL activity database, using the same URL convention as BT Upload.
    # Set DATABASE_URL directly OR set DB_SECRET_NAME (+ GCS key) to resolve it.
    db_secret_name: str = ""
    database_url: str = ""
    db_schema: str = "public"
    gcs_key_file: str = ""
    gcs_key_file_host_path: str = ""
    # When true, each uploaded/downloaded file's content is stored
    # base64-encoded in file_activity.file_base64; false leaves it NULL.
    store_file_base64: bool = True

    # ── Windows identity (ported from bt-upload-app) ───────────────────────
    #   "jwt"   = auth-server validates NTLM/password against AD and issues a
    #             JWT; every /api call must carry it (BT Upload's default).
    #   "ntlm"  = legacy browser NTLM *detection* on GET /api/me — labels work
    #             but authenticates nothing; anonymous users still get through.
    #   "proxy" = Apache GSSAPI/Kerberos X-Remote-User (BT Upload's Apache mode).
    auth_method: str = "jwt"
    # HS256 secret shared with auth-server; required when AUTH_METHOD=jwt.
    jwt_secret: str = ""
    # The browser silently completes an NTLM handshake on GET /api/me, then
    # the Windows username is resolved to a full name via Active Directory.
    # Only /api/me challenges; every other endpoint works without identity.
    ntlm_enabled: bool = True
    # Cookie-signing secret; when empty one is derived from AD_BIND_PASSWORD.
    ntlm_session_secret: str = ""
    # Fallback identity (sAMAccountName) when no NTLM handshake is possible.
    windows_user: str = ""
    # Active Directory / LDAP (same values bt-upload-app uses).
    ad_dc: str = "samba-ad.ad.one-nds.net"
    ad_base_dn: str = "DC=ad,DC=one-nds,DC=net"
    ad_bind_user: str = ""       # Optional service account for LDAP bind
    ad_bind_password: str = ""   # Optional service account password

    # Where anonymous usage events are appended (JSONL). Once DATABASE_URL is
    # in use, usage logging is the natural first thing to move into the DB.
    usage_log_path: str = "data/usage_logs.jsonl"

    # Folder holding the national pricing map KMZ drawn as a reference layer.
    # Empty means "look in national_pricing_map/ next to the backend or at the
    # repo root", which is what both Docker and a local checkout want.
    reference_layer_dir: str = ""

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @model_validator(mode="after")
    def resolve_database_url(self) -> "Settings":
        if (self.database_url or "").strip():
            return self

        secret_ref = (self.db_secret_name or "").strip()
        if not secret_ref:
            return self

        if secret_ref.startswith(("postgresql://", "postgres://")):
            self.database_url = secret_ref
            return self

        key_file = resolve_gcp_credentials_path(
            gcs_key_file=self.gcs_key_file,
            gcs_key_file_host_path=self.gcs_key_file_host_path,
        )
        if not key_file:
            raise ValueError(
                "DB_SECRET_NAME is set but no service account JSON was found. "
                "Set GCS_KEY_FILE_HOST_PATH (or GOOGLE_APPLICATION_CREDENTIALS) "
                "to your .json key file, or set DATABASE_URL directly in .env."
            )
        try:
            self.database_url = _fetch_secret(secret_ref, key_file)
        except Exception as exc:
            raise ValueError(
                f"Could not resolve DATABASE_URL from DB_SECRET_NAME: {exc}"
            ) from exc
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
