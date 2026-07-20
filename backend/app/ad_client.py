"""Windows Active Directory lookup via LDAP (ldap3).

Ported from bt-upload-app's `services/ad_client.py`. Never raises to the
caller's caller: any directory problem (server unreachable, bad bind, no
entry) comes back as None and the app keeps working without a display name.
"""
from __future__ import annotations

import logging

from ldap3 import ALL, ANONYMOUS, SIMPLE, SUBTREE, Connection, Server
from ldap3.utils.conv import escape_filter_chars

from .config import get_settings

logger = logging.getLogger(__name__)


def lookup_ad_user(username: str) -> dict | None:
    """Query AD for a sAMAccountName; dict of profile attributes, or None."""
    if not username:
        return None

    settings = get_settings()
    if not (settings.ad_dc or "").strip():
        return None

    try:
        server = Server(settings.ad_dc, port=389, get_info=ALL, connect_timeout=5)
        bind_user = settings.ad_bind_user or None
        bind_pw = settings.ad_bind_password or None

        # SIMPLE bind when a service account is configured, else ANONYMOUS.
        auth = SIMPLE if (bind_user and bind_pw) else ANONYMOUS
        conn = Connection(
            server, user=bind_user, password=bind_pw, authentication=auth, auto_bind=True
        )

        safe_username = escape_filter_chars(username)
        conn.search(
            settings.ad_base_dn,
            f"(sAMAccountName={safe_username})",
            SUBTREE,
            attributes=[
                "sAMAccountName",
                "distinguishedName",
                "memberOf",
                "displayName",
                "cn",
                "givenName",
                "sn",
                "mail",
            ],
        )

        if not conn.entries:
            logger.info("AD: no entry found for %r", username)
            return None

        entry = conn.entries[0]

        def _attr(name: str) -> str | None:
            if not hasattr(entry, name):
                return None
            value = getattr(entry, name)
            if value is None:
                return None
            text = str(value).strip()
            return text or None

        record = {
            "sam_account_name": _attr("sAMAccountName") or username,
            "distinguished_name": _attr("distinguishedName"),
            "member_of": list(entry.memberOf) if entry.memberOf else [],
            "displayName": _attr("displayName"),
            "cn": _attr("cn"),
            "givenName": _attr("givenName"),
            "sn": _attr("sn"),
            "email": _attr("mail") or "",
        }
        from .identity import display_name_from_ad_record

        record["display_name"] = display_name_from_ad_record(record)
        return record
    except Exception as exc:
        logger.warning("AD lookup failed for %r: %s", username, exc)
        return None
