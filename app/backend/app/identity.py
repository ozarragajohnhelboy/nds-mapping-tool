"""Turn a raw Windows login into a person's display name (via LDAP).

Ported from bt-upload-app's `services/ad_identity.py` — same normalization
and same displayName/cn/givenName+sn preference order, so both apps label
the same person the same way.

One deliberate deviation: bt-upload-app lru_caches lookup results forever,
including failures — fine on a server that always sees AD. This app runs on
laptops that roam off the office network, so here successes cache forever
but failures are retried after a short window (the name appears as soon as
AD is reachable again, no container restart needed).
"""

from __future__ import annotations

import logging
import re
import time

from .ad_client import lookup_ad_user

logger = logging.getLogger(__name__)

_DOMAIN_PREFIX_RE = re.compile(r"^[^\\]+\\(.+)$")

# sAMAccountName → (display name or None, monotonic time of the lookup)
_cache: dict[str, tuple[str | None, float]] = {}
_FAILURE_RETRY_SECONDS = 120.0


def normalize_sam_account_name(raw: str) -> str:
    """Strip DOMAIN\\user or user@domain down to sAMAccountName."""
    text = (raw or "").strip()
    if not text:
        return ""
    match = _DOMAIN_PREFIX_RE.match(text)
    if match:
        text = match.group(1).strip()
    if "@" in text:
        text = text.split("@", 1)[0].strip()
    return text


def remote_user_from_proxy_headers(
    *,
    x_remote_user: str | None = None,
    remote_user: str | None = None,
) -> str | None:
    """Identity forwarded by Apache mod_auth_gssapi (same contract as BT Upload)."""
    for value in (x_remote_user, remote_user):
        text = (value or "").strip()
        if text:
            return text
    return None


def display_name_from_ad_record(record: dict | None) -> str | None:
    """LDAP display name (displayName, cn, or givenName + sn)."""
    if not record:
        return None

    for key in ("display_name", "displayName", "cn"):
        value = record.get(key)
        if value is not None:
            text = str(value).strip()
            if text:
                return text

    given = str(record.get("givenName") or record.get("given_name") or "").strip()
    surname = str(record.get("sn") or record.get("surname") or "").strip()
    if given and surname:
        return f"{given} {surname}"
    if given:
        return given

    return None


def cached_display_name(remote_user: str) -> str | None:
    """Last known display name for this login — no network, cache only."""
    sam = normalize_sam_account_name(remote_user or "")
    hit = _cache.get(sam)
    return hit[0] if hit else None


def resolve_created_by_display_name(remote_user: str) -> str | None:
    """Map a Windows login to its LDAP displayName; None when LDAP has none."""
    sam = normalize_sam_account_name(remote_user or "")
    if not sam:
        return None

    hit = _cache.get(sam)
    if hit and (hit[0] is not None or time.monotonic() - hit[1] < _FAILURE_RETRY_SECONDS):
        return hit[0]

    try:
        ad_info = lookup_ad_user(sam)
    except Exception as exc:
        logger.warning("LDAP lookup failed for %r: %s", sam, exc)
        ad_info = None

    name = display_name_from_ad_record(ad_info)
    _cache[sam] = (name, time.monotonic())
    return name
