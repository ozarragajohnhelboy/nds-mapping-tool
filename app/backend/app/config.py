"""Application settings, loaded from environment variables / .env file.

For local development a single `.env` at the project root (app/) is picked up
via the "../.env" entry below (the backend runs with `backend/` as its CWD).
In Docker, docker-compose injects the same variables through `env_file`.
"""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict

APP_VERSION = "4.0"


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
    database_url: str = ""
    db_schema: str = "public"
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

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
