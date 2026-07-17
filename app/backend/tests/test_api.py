import io
import json
import zipfile

import pytest
from fastapi.testclient import TestClient

from app import ntlm_sso, routes
from app.config import get_settings
from app.main import create_app


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("USAGE_LOG_PATH", str(tmp_path / "usage.jsonl"))
    monkeypatch.setenv("WINDOWS_USER", "test-user")
    monkeypatch.setattr(ntlm_sso, "resolve_created_by_display_name", lambda _user: None)
    activity_records = []
    monkeypatch.setattr(
        routes,
        "record_file_activity",
        lambda **record: activity_records.append(record),
    )
    get_settings.cache_clear()
    test_client = TestClient(create_app())
    test_client.activity_records = activity_records
    yield test_client
    get_settings.cache_clear()


def test_health(client):
    body = client.get("/api/health").json()
    assert body["status"] == "ok"


def test_config_exposes_domain_constants(client):
    body = client.get("/api/config").json()
    assert body["defaultRegion"] == "NOCAL"
    assert [r["key"] for r in body["regions"]] == [
        "NOCAL", "SOCAL", "FL_SE", "NE_MIDATL", "SOUTH_CENTRAL",
    ]
    south = body["regions"][-1]
    assert south["allowSpeedToggle"] is True
    assert south["filenameTemplate"].startswith("MAP_(Firm)")
    assert len(body["otherPinPresets"]) == 8
    assert "googleMapsApiKey" in body


def test_parse_endpoint_roundtrip(client, sample_input_kmz):
    response = client.post(
        "/api/parse",
        files={"file": ("input.kmz", sample_input_kmz, "application/octet-stream")},
    )
    assert response.status_code == 200
    body = response.json()
    assert len(body["pins"]) == 13
    assert body["pins"][0]["origName"] == "TMC-001"
    assert body["pins"][0]["type"] == "TMC"


def test_parse_rejects_garbage(client):
    response = client.post(
        "/api/parse", files={"file": ("bad.kmz", b"not a zip", "application/zip")}
    )
    assert response.status_code == 422
    assert "KMZ" in response.json()["detail"]


def test_parse_csv_endpoint(client):
    response = client.post(
        "/api/parse-csv",
        files={"file": ("locs.csv", b"Street,City,State\nMain St,Austin,TX\n", "text/csv")},
    )
    assert response.status_code == 200
    assert response.json()["rows"] == [
        {"street": "Main St", "city": "Austin", "state": "TX",
         "address": "Main St, Austin, TX"}
    ]


def test_generate_endpoint_returns_kmz(client):
    payload = {
        "pins": [
            {"lat": 40.6, "lon": -73.9, "origName": "A", "type": "TMC",
             "tmcDuration": "6HR", "persons": 2},
            {"lat": 40.7, "lon": -73.8, "origName": "B", "type": "ATR",
             "speedRequest": True, "atrDurationCustom": "48"},
        ],
        "region": "SOUTH_CENTRAL",
        "fileName": "My Map",
    }
    response = client.post("/api/generate", json=payload)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/vnd.google-earth.kmz")
    assert "My%20Map.kmz" in response.headers["content-disposition"]
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        kml = archive.read("doc.kml").decode("utf-8")
    assert "<name>TMC-001 6HR (2 PERSON)</name>" in kml
    assert "<name>ATR-001 48-HR VOLUME</name>" in kml
    assert "#atrPinGreen" in kml


def test_successful_uploads_and_downloads_are_recorded(client, sample_input_kmz):
    client.post(
        "/api/parse",
        files={"file": ("input.kmz", sample_input_kmz, "application/octet-stream")},
    )
    client.post(
        "/api/parse-csv",
        files={"file": ("locations.csv", b"Main St,Austin,TX\n", "text/csv")},
    )
    client.post(
        "/api/generate",
        json={"pins": [{"lat": 40.6, "lon": -73.9}], "fileName": "My Map"},
    )

    assert client.activity_records == [
        {
            "filename": "input.kmz", "file_type": "KMZ",
            "action": "upload", "created_by": "test-user",
        },
        {
            "filename": "locations.csv", "file_type": "CSV",
            "action": "upload", "created_by": "test-user",
        },
        {
            "filename": "My Map.kmz", "file_type": "KMZ",
            "action": "download", "created_by": "test-user",
        },
    ]


def test_generate_rejects_empty_pin_list(client):
    assert client.post("/api/generate", json={"pins": []}).status_code == 422


def test_generate_rejects_bad_region(client):
    payload = {"pins": [{"lat": 1, "lon": 1}], "region": "MOON"}
    assert client.post("/api/generate", json=payload).status_code == 422


def test_usage_appends_jsonl(client, tmp_path):
    response = client.post("/api/usage", json={"name": "Gab"})
    assert response.json() == {"ok": True}
    client.post("/api/usage", json={})
    lines = (tmp_path / "usage.jsonl").read_text().strip().splitlines()
    assert json.loads(lines[0])["name"] == "Gab"
    assert json.loads(lines[1])["name"] == "Anonymous"
