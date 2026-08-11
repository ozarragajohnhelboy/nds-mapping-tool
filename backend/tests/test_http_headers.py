"""Header values must survive names the latin-1 codec cannot encode."""
from urllib.parse import unquote

import pytest

from app.http_headers import encode_header_text


def test_plain_ascii_name_is_unchanged():
    """The common case still reads as itself in DevTools."""
    assert encode_header_text("Gabriel Ayra Reyes") == "Gabriel Ayra Reyes"


@pytest.mark.parametrize(
    "name",
    [
        "José Peña",       # latin-1 range — worked before, must keep working
        "Łukasz Nowak",    # U+0141: the character that used to 500 the request
        "O’Brien",         # typographic apostrophe, as AD sometimes stores it
        "张伟",
    ],
)
def test_names_outside_latin1_round_trip(name):
    encoded = encode_header_text(name)
    encoded.encode("latin-1")  # what Starlette does; must not raise
    assert unquote(encoded) == name


def test_carriage_returns_cannot_reach_a_header_value():
    """A directory value with CRLF must not be able to inject a header."""
    encoded = encode_header_text("Evil\r\nX-Admin: true")
    assert "\r" not in encoded and "\n" not in encoded
    assert encoded == "Evil%0D%0AX-Admin%3A true"


def test_surrounding_whitespace_is_dropped():
    """HTTP strips whitespace around field values anyway — do it predictably."""
    assert encode_header_text("  Peña  ") == "Pe%C3%B1a"
