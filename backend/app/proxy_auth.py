"""BT Upload-compatible Apache GSSAPI/Kerberos Windows authentication."""

from __future__ import annotations

import asyncio
import uuid

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from .config import get_settings
from .http_headers import encode_header_text
from .identity import (
    normalize_sam_account_name,
    remote_user_from_proxy_headers,
    resolve_created_by_display_name,
)


_AUTH_EXEMPT_PREFIXES = (
    "/health",
    "/api/health",
    "/docs",
    "/openapi.json",
    "/redoc",
)


class ProxyAuthMiddleware(BaseHTTPMiddleware):
    """Require the Windows identity authenticated and forwarded by Apache."""

    async def dispatch(self, request: Request, call_next) -> Response:
        correlation_id = request.headers.get("x-request-id") or str(uuid.uuid4())
        request.state.correlation_id = correlation_id

        if not self._requires_proxy_user(request.url.path):
            self._clear_identity(request)
            response = await call_next(request)
            response.headers["X-Request-ID"] = correlation_id
            return response

        remote_user = remote_user_from_proxy_headers(
            x_remote_user=request.headers.get("x-remote-user"),
            remote_user=request.headers.get("remote-user"),
        )
        source = "proxy"
        if not remote_user:
            remote_user = (get_settings().windows_user or "").strip()
            source = "fallback"

        if not remote_user:
            return JSONResponse(
                status_code=401,
                content={
                    "detail": (
                        "Authentication required. Access the Mapping Tool through "
                        "Apache with Kerberos/GSSAPI (REMOTE_USER header missing)."
                    )
                },
                headers={"X-Request-ID": correlation_id},
            )

        sam = normalize_sam_account_name(remote_user)
        created_by = await asyncio.to_thread(
            resolve_created_by_display_name, remote_user
        )
        request.state.remote_user = remote_user
        request.state.sam_account_name = sam or None
        request.state.created_by = created_by
        request.state.identity_source = source

        response = await call_next(request)
        response.headers["X-Request-ID"] = correlation_id
        if created_by:
            response.headers["X-Created-By"] = encode_header_text(created_by)
        return response

    @staticmethod
    def _clear_identity(request: Request) -> None:
        request.state.remote_user = None
        request.state.sam_account_name = None
        request.state.created_by = None
        request.state.identity_source = None

    @staticmethod
    def _requires_proxy_user(path: str) -> bool:
        if not path.startswith("/api"):
            return False
        return not any(
            path == prefix or path.startswith(f"{prefix}/")
            for prefix in _AUTH_EXEMPT_PREFIXES
        )
