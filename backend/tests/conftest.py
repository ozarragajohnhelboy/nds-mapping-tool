import os
from pathlib import Path

import jwt as pyjwt
import pytest

DATA_DIR = Path(__file__).parent / "data"

#: Shared with the auth-server in production; fixed here so tests can sign one.
TEST_JWT_SECRET = "test-jwt-secret-0123456789abcdef"  # 32 bytes: HS256 minimum

# app.main builds its app at import time, which AUTH_METHOD=jwt refuses to do
# without a secret — conftest is imported first, so set one for the whole run.
os.environ.setdefault("JWT_SECRET", TEST_JWT_SECRET)


def make_token(
    username: str = "test-user",
    name: str = "Test User",
    secret: str = TEST_JWT_SECRET,
    source: str = "ad",
) -> str:
    """A token shaped exactly like the auth-server's (username/name/email/source)."""
    return pyjwt.encode(
        {"username": username, "name": name, "email": "", "source": source},
        secret,
        algorithm="HS256",
    )


def auth_header(**kwargs) -> dict:
    return {"Authorization": f"Bearer {make_token(**kwargs)}"}


@pytest.fixture
def sample_input_kmz() -> bytes:
    return (DATA_DIR / "sample_input.kmz").read_bytes()


@pytest.fixture
def expected_doc_kml() -> str:
    return (DATA_DIR / "expected_doc.kml").read_text(encoding="utf-8")
