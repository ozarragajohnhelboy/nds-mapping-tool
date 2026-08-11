"""Require a valid JWT (issued by the auth-server) on every /api call.

Ported from bt-upload-app's `middleware/jwt_auth.py`. Unlike this app's older
``ntlm_sso`` middleware — which only *labelled* work and let anonymous users
through — this one is a real gate: no Bearer token, no API. Cancelling the
browser's Windows prompt therefore leaves the SPA with nothing to talk to, and
the frontend shows its own sign-in screen instead of the app.

Flow:
  React  →  GET /auth/api/auth/ntlm  →  auth-server validates against AD → JWT
  React stores the JWT and attaches ``Authorization: Bearer <token>`` to /api/*
  FastAPI (this middleware) verifies it → request.state.created_by / remote_user

A request from an *external* account also refreshes that account's row in
``app_users`` (at most once per user per few minutes), so its ``last_login_at``
reflects real use — a browser holding a valid JWT never signs in again. Staff
requests write nothing: ``app_users`` holds external accounts only.

It sets exactly the request.state fields the routes already read, so
``_created_by()`` and ``GET /api/me`` work unchanged:
  request.state.remote_user        — Windows sAMAccountName
  request.state.sam_account_name   — same (already normalised by auth-server)
  request.state.created_by         — AD displayName (JWT "name" claim)
  request.state.correlation_id     — X-Request-ID
"""

from __future__ import annotations

import logging
import time
import uuid

import jwt as pyjwt
from starlette.concurrency import run_in_threadpool
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from .config import get_settings
from .database import record_user_activity
from .http_headers import encode_header_text

logger = logging.getLogger(__name__)

# The auth-server stamps an external sign-in, but a browser holding a valid JWT
# never signs in again — it just uses the API. So a verified request from an
# external account refreshes its row, throttled to one write per user per window
# (a write per API call would be pure noise).
_ACTIVITY_INTERVAL_SECONDS = 300.0
_last_activity_write: dict[str, float] = {}

# Kept in step with bt-upload-app: health/docs stay reachable so container
# healthchecks and the API explorer work before anyone has signed in.
_EXEMPT_PREFIXES = (
    "/health",
    "/api/health",
    "/docs",
    "/openapi.json",
    "/redoc",
    "/favicon.ico",
)


class JwtAuthMiddleware(BaseHTTPMiddleware):
    """Verify the Bearer JWT on every /api/* request; 401 when absent/invalid."""

    async def dispatch(self, request: Request, call_next) -> Response:
        correlation_id = request.headers.get("x-request-id") or str(uuid.uuid4())
        request.state.correlation_id = correlation_id

        path = request.url.path
        if self._is_exempt(path) or not path.startswith("/api"):
            self._clear_identity(request)
            response = await call_next(request)
            response.headers["X-Request-ID"] = correlation_id
            return response

        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return self._unauthorized(
                "Sign-in required. Expected: Authorization: Bearer <token>",
                correlation_id,
            )

        jwt_secret = (get_settings().jwt_secret or "").strip()
        if not jwt_secret:
            logger.error("JWT_SECRET is not configured — cannot verify tokens.")
            return JSONResponse(
                status_code=500,
                content={"detail": "Server auth misconfiguration."},
                headers={"X-Request-ID": correlation_id},
            )

        token = auth_header[len("Bearer "):]
        try:
            payload = pyjwt.decode(token, jwt_secret, algorithms=["HS256"])
        except pyjwt.ExpiredSignatureError:
            return self._unauthorized("Session expired. Please sign in again.", correlation_id)
        except pyjwt.InvalidTokenError as exc:
            return self._unauthorized(f"Invalid session token: {exc}", correlation_id)

        username = payload.get("username", "")
        if not username:
            return self._unauthorized("Invalid session token: no username.", correlation_id)
        name = payload.get("name") or username

        # "external" marks an account from the app_users table — a partner
        # with no AD entry, so nothing downstream should try to look them up.
        is_external = payload.get("source") == "external"

        request.state.remote_user = username
        request.state.sam_account_name = None if is_external else username
        request.state.created_by = name
        request.state.identity_source = "external" if is_external else "jwt"
        request.state.user_info = {
            "username": username,
            "name": name,
            "email": payload.get("email", ""),
        }

        if is_external:
            await self._note_activity(username)

        response = await call_next(request)
        response.headers["X-Request-ID"] = correlation_id
        if name:
            response.headers["X-Created-By"] = encode_header_text(name)
        return response

    @staticmethod
    async def _note_activity(username: str) -> None:
        """Refresh an external account's app_users row; never break a request.

        Only ever called for external accounts — staff have no row to refresh.
        """
        if not (get_settings().database_url or "").strip():
            return  # no database configured — nothing to refresh
        key = username.strip().lower()
        now = time.monotonic()
        last = _last_activity_write.get(key)
        if last is not None and now - last < _ACTIVITY_INTERVAL_SECONDS:
            return
        # Claim the slot before the write so a burst of parallel requests does
        # not all queue up their own round-trip to the database.
        _last_activity_write[key] = now
        try:
            await run_in_threadpool(
                record_user_activity,
                username=username,
                source="external",
            )
        except Exception as exc:  # noqa: BLE001 — usage tracking is never fatal
            logger.warning("Could not record activity for %r: %s", username, exc)
            # Let the next request retry rather than staying quiet for the window.
            _last_activity_write.pop(key, None)

    @staticmethod
    def _unauthorized(detail: str, correlation_id: str) -> JSONResponse:
        return JSONResponse(
            status_code=401,
            content={"detail": detail},
            headers={"X-Request-ID": correlation_id},
        )

    @staticmethod
    def _clear_identity(request: Request) -> None:
        request.state.remote_user = None
        request.state.sam_account_name = None
        request.state.created_by = None
        request.state.identity_source = None

    @staticmethod
    def _is_exempt(path: str) -> bool:
        return any(path == p or path.startswith(f"{p}/") for p in _EXEMPT_PREFIXES)
