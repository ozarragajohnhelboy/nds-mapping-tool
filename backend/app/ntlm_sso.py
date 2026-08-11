"""Auto sign-in: detect the Windows user, no password prompt, no login page.

Ported from bt-upload-app's `middleware/ntlm_auth.py` (pure-Python NTLM SSO)
with one deliberate change of scope: bt-upload-app *requires* identity on all
/api routes, while the mapping tool only *labels* work — so here the browser
handshake happens exclusively on ``GET /api/me`` and every other endpoint
keeps working exactly as before, user detected or not.

How the 3-step HTTP handshake works (identical to bt-upload-app):
  1. Browser calls /api/me with no Authorization header
     → server answers 401 ``WWW-Authenticate: NTLM``
  2. Browser sends an NTLM Type 1 (Negotiate) token
     → server answers 401 + Type 2 (Challenge) token
  3. Browser sends a Type 3 (Authenticate) token
     → middleware parses the raw binary to extract the Windows username
     → LDAP lookup → display name → request.state.created_by

Domain-joined Windows PCs complete this silently. Afterwards a signed cookie
(24 h) remembers the user, so every later request — including /api/usage —
carries the identity without re-handshaking. ``WINDOWS_USER`` (env) is the
fallback identity when no handshake is possible (mirrors bt-upload-app's
proxy_auth local-dev fallback), and is attached to every local request.

SECURITY NOTE (same trade-off bt-upload-app documents): the username in the
Type 3 message is not cryptographically verified against a domain controller,
so this mechanism *identifies* rather than *authenticates*. Acceptable for
labelling usage on a trusted intranet; not a security boundary.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import logging
import struct
import uuid

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

from .config import get_settings
from .http_headers import encode_header_text
from .identity import (
    cached_display_name,
    normalize_sam_account_name,
    resolve_created_by_display_name,
)

logger = logging.getLogger(__name__)

_NTLMSSP_SIGNATURE = b"NTLMSSP\x00"
_SESSION_COOKIE = "mt_user_session"
_SESSION_MAX_AGE = 86400  # 24h — one handshake per browser per day
_ME_PATH = "/api/me"


class NtlmSsoMiddleware(BaseHTTPMiddleware):
    """
    Sets the same request.state fields as bt-upload-app's middleware:
      request.state.remote_user       — raw username (e.g. "nds-26013")
      request.state.sam_account_name  — normalised sAMAccountName
      request.state.created_by        — LDAP displayName (None if LDAP miss)
      request.state.identity_source   — "ntlm" | "session" | "fallback" | None
    """

    async def dispatch(self, request: Request, call_next) -> Response:
        correlation_id = request.headers.get("x-request-id") or str(uuid.uuid4())
        request.state.correlation_id = correlation_id
        request.state.remote_user = None
        request.state.sam_account_name = None
        request.state.created_by = None
        request.state.identity_source = None

        # A prior handshake leaves a signed cookie — honour it on every path
        # so usage logging (and anything else) can see who is working. Only
        # /api/me may touch LDAP; other paths use the cache and never stall.
        session_user = _session_user_from_cookie(request.cookies.get(_SESSION_COOKIE))
        if session_user:
            await _attach_identity(
                request,
                session_user,
                "session",
                resolve=request.url.path == _ME_PATH,
            )

        # The local fallback follows every request so activity records carry
        # the same account shown by /api/me. A real signed session wins.
        settings = get_settings()
        fallback = (settings.windows_user or "").strip()
        if not request.state.remote_user and fallback:
            await _attach_identity(request, fallback, "fallback")

        # Only /api/me ever drives the handshake; nothing else is touched.
        if request.url.path != _ME_PATH or request.state.remote_user:
            response = await call_next(request)
            return _decorate_response(response, request, correlation_id)

        auth = request.headers.get("Authorization", "")
        if auth.upper().startswith("NTLM "):
            return await self._continue_handshake(
                request, call_next, auth, correlation_id
            )

        want_challenge = (
            settings.ntlm_enabled and request.query_params.get("challenge") != "0"
        )
        if want_challenge:
            return _challenge_response(correlation_id=correlation_id)

        response = await call_next(request)
        return _decorate_response(response, request, correlation_id)

    async def _continue_handshake(
        self, request: Request, call_next, auth: str, correlation_id: str
    ) -> Response:
        try:
            token = base64.b64decode(auth.split(" ", 1)[1].strip())
        except Exception:
            token = b""

        if not token.startswith(_NTLMSSP_SIGNATURE) or len(token) < 12:
            return _challenge_response(correlation_id=correlation_id)

        msg_type = struct.unpack_from("<I", token, 8)[0]

        # Step 2: Type 1 (Negotiate) → answer with Type 2 (Challenge).
        if msg_type == 1:
            challenge_b64 = base64.b64encode(_build_ntlm_type2()).decode()
            return _challenge_response(
                f"NTLM {challenge_b64}", correlation_id=correlation_id
            )

        # Step 3: Type 3 (Authenticate) → extract the username.
        if msg_type == 3:
            username = _extract_username(token)
            if username:
                logger.info("NTLM handshake complete for user=%r", username)
                await _attach_identity(request, username, "ntlm")
                response = await call_next(request)
                response.set_cookie(
                    key=_SESSION_COOKIE,
                    value=_sign_session(username),
                    max_age=_SESSION_MAX_AGE,
                    httponly=True,
                    samesite="lax",
                    path="/",
                )
                return _decorate_response(response, request, correlation_id)

        return _challenge_response(correlation_id=correlation_id)


def _challenge_response(
    header_value: str = "NTLM", *, correlation_id: str | None = None
) -> Response:
    headers = {"WWW-Authenticate": header_value}
    if correlation_id:
        headers["X-Request-ID"] = correlation_id
    return Response(status_code=401, headers=headers)


def _decorate_response(
    response: Response, request: Request, correlation_id: str
) -> Response:
    """Expose the same request/creator metadata headers as BT Upload."""
    response.headers["X-Request-ID"] = correlation_id
    created_by = getattr(request.state, "created_by", None)
    if created_by:
        response.headers["X-Created-By"] = encode_header_text(created_by)
    return response


async def _attach_identity(
    request: Request, username: str, source: str, *, resolve: bool = True
) -> None:
    sam = normalize_sam_account_name(username)
    if resolve:
        # LDAP runs in a thread (network I/O); cached per user after a hit.
        created_by = await asyncio.to_thread(resolve_created_by_display_name, username)
    else:
        created_by = cached_display_name(username)
    request.state.remote_user = username
    request.state.sam_account_name = sam or None
    request.state.created_by = created_by
    request.state.identity_source = source


# ── Session cookie helpers (same signing scheme as bt-upload-app) ─────────────

def _session_secret() -> str:
    settings = get_settings()
    explicit = (settings.ntlm_session_secret or "").strip()
    if explicit:
        return explicit
    bind_pw = (settings.ad_bind_password or "").strip()
    if bind_pw:
        return hashlib.sha256(f"mapping-tool-ntlm:{bind_pw}".encode()).hexdigest()
    return "mapping-tool-ntlm-dev-only"


def _sign_session(username: str) -> str:
    payload = base64.urlsafe_b64encode(username.encode("utf-8")).decode("ascii")
    sig = hmac.new(
        _session_secret().encode("utf-8"),
        payload.encode("ascii"),
        hashlib.sha256,
    ).hexdigest()
    return f"{payload}.{sig}"


def _session_user_from_cookie(cookie_value: str | None) -> str | None:
    if not cookie_value or "." not in cookie_value:
        return None
    payload, sig = cookie_value.rsplit(".", 1)
    expected = hmac.new(
        _session_secret().encode("utf-8"),
        payload.encode("ascii"),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        username = (
            base64.urlsafe_b64decode(payload.encode("ascii")).decode("utf-8").strip()
        )
    except Exception:
        return None
    return username or None


# ── NTLM binary helpers (verbatim from bt-upload-app) ─────────────────────────

def _build_ntlm_type2() -> bytes:
    """
    Build a minimal NTLM Type 2 (Challenge) message.

    The server challenge is random per-call. Without a domain controller we
    cannot verify the client response — but we don't need to: we only need
    the browser to complete the handshake and send the Type 3 message that
    contains the plaintext username.

    Message layout:
      0-7   Signature     "NTLMSSP\\0"
      8-11  MessageType   2
      12-19 TargetName    SecurityBuffer (empty)
      20-23 NegotiateFlags
      24-31 ServerChallenge  (8 random bytes)
      32-39 Reserved
      40-47 TargetInfo    SecurityBuffer (empty)
    """
    # Flags: UNICODE | REQUEST_TARGET | NTLM | EXTENDED_SESSIONSECURITY
    flags = (
        0x00000001  # NTLMSSP_NEGOTIATE_UNICODE
        | 0x00000004  # NTLMSSP_REQUEST_TARGET
        | 0x00000200  # NTLMSSP_NEGOTIATE_NTLM
        | 0x00080000  # NTLMSSP_NEGOTIATE_EXTENDED_SESSIONSECURITY
    )
    server_challenge = uuid.uuid4().bytes[:8]  # 8 random bytes
    empty_buffer = struct.pack("<HHI", 0, 0, 56)  # Len=0 MaxLen=0 Offset=56

    return (
        _NTLMSSP_SIGNATURE
        + struct.pack("<I", 2)          # MessageType = 2
        + empty_buffer                  # TargetName SecurityBuffer
        + struct.pack("<I", flags)      # NegotiateFlags
        + server_challenge              # ServerChallenge (8 bytes)
        + b"\x00" * 8                   # Reserved
        + empty_buffer                  # TargetInfo SecurityBuffer
    )


def _extract_username(token: bytes) -> str | None:
    """
    Parse NTLM Type 3 (Authenticate) and return the UserName field.

    Type 3 SecurityBuffer layout — each SecurityBuffer is:
        Len     USHORT  (2 bytes)
        MaxLen  USHORT  (2 bytes)
        Offset  ULONG   (4 bytes)

    Field offsets from start of message:
        12  LmChallengeResponse
        20  NtChallengeResponse
        28  DomainName
        36  UserName            ← we want this
        44  Workstation
        52  EncryptedRandomSessionKey

    Username is encoded as UTF-16-LE.
    """
    try:
        user_len    = struct.unpack_from("<H", token, 36)[0]  # Len at offset 36
        user_offset = struct.unpack_from("<I", token, 40)[0]  # Offset at offset 40

        if user_len == 0 or user_offset + user_len > len(token):
            return None

        raw = token[user_offset: user_offset + user_len]
        username = raw.decode("utf-16-le").strip()
        return username or None

    except Exception as exc:
        logger.warning("NTLM Type 3 parse failed: %s", exc)
        return None
