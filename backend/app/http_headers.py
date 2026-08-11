"""Percent-encoding for response headers that carry free text.

Starlette encodes header values as latin-1, so a value holding anything outside
that range raises UnicodeEncodeError. In the auth middlewares that write
``X-Created-By`` the raise lands *after* ``call_next`` — the route has already
run and committed its database row, and the user gets a 500 on a request that
otherwise succeeded. Display names come from Active Directory, so they carry
whatever a person's name carries: "Łukasz", "O'Brien" with a typographic
apostrophe, "张伟".

Percent-encoded UTF-8 is what RFC 8187 prescribes for non-ASCII in headers, and
it is already how ``Content-Disposition`` carries filenames in routes.py.
"""

from __future__ import annotations

from urllib.parse import quote


def encode_header_text(value: str) -> str:
    """Free text made safe to put in a response header.

    Space stays literal — it is legal inside a field value, and keeping it
    means the common "Gabriel Ayra Reyes" reads unchanged in DevTools while
    "Łukasz Nowak" becomes "%C5%81ukasz Nowak". Everything else outside the
    unreserved set is percent-encoded, which also rules out CR/LF reaching a
    header value from the directory.
    """
    return quote((value or "").strip(), safe=" ")
