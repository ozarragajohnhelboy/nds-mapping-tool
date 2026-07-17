from pathlib import Path

import pytest

DATA_DIR = Path(__file__).parent / "data"


@pytest.fixture
def sample_input_kmz() -> bytes:
    return (DATA_DIR / "sample_input.kmz").read_bytes()


@pytest.fixture
def expected_doc_kml() -> str:
    return (DATA_DIR / "expected_doc.kml").read_text(encoding="utf-8")
