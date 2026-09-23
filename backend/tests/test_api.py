import base64
import io
import json
import zipfile
from xml.sax.saxutils import escape

import pytest
from fastapi.testclient import TestClient

from app import ntlm_sso, routes
from app.config import get_settings
from app.main import create_app

from conftest import TEST_JWT_SECRET, auth_header


@pytest.fixture
def client(tmp_path, monkeypatch, request):
    monkeypatch.setenv("USAGE_LOG_PATH", str(tmp_path / "usage.jsonl"))
    monkeypatch.setenv("WINDOWS_USER", "test-user")
    monkeypatch.setenv("JWT_SECRET", TEST_JWT_SECRET)
    # Indirect parametrization may supply extra env overrides, e.g.
    # {"STORE_FILE_BASE64": "false"}.
    for key, value in getattr(request, "param", {}).items():
        monkeypatch.setenv(key, value)
    monkeypatch.setattr(ntlm_sso, "resolve_created_by_display_name", lambda _user: None)
    activity_records = []
    monkeypatch.setattr(
        routes,
        "record_file_activity",
        lambda **record: activity_records.append(record),
    )
    get_settings.cache_clear()
    # Every /api call needs a Bearer token now — sign one for the whole suite.
    test_client = TestClient(create_app(), headers=auth_header())
    test_client.activity_records = activity_records
    yield test_client
    get_settings.cache_clear()


def _xlsx_of(rows: list[list[str]]) -> bytes:
    """The smallest workbook that holds these cells, as inline strings."""
    columns = "ABCDEFGH"
    sheet_rows = "".join(
        "<row r=\"{}\">{}</row>".format(
            index,
            "".join(
                f'<c r="{columns[column]}{index}" t="inlineStr"><is><t>'
                f"{escape(value)}</t></is></c>"
                for column, value in enumerate(row)
            ),
        )
        for index, row in enumerate(rows, start=1)
    )
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr(
            "xl/workbook.xml",
            """<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>
</workbook>""",
        )
        archive.writestr(
            "xl/_rels/workbook.xml.rels",
            """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
</Relationships>""",
        )
        archive.writestr(
            "xl/worksheets/sheet1.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            f"<sheetData>{sheet_rows}</sheetData></worksheet>",
        )
    return out.getvalue()


def _simple_location_xlsx() -> bytes:
    return _xlsx_of(
        [
            ["Street", "City", "State"],
            ["Creek Rd & CR 40", "Hyde Park", "NY"],
        ]
    )


def _route_list_xlsx() -> bytes:
    return _xlsx_of(
        [
            ["Main Road", "Beginning", "Ending", "Custom_ID", "City", "State"],
            ["Creek Rd", "East Dorsey Ln", "NY 9G", "821007", "Hyde Park", "NY"],
        ]
    )


def test_health(client):
    body = client.get("/api/health").json()
    assert body["status"] == "ok"


def test_config_exposes_domain_constants(client):
    body = client.get("/api/config").json()
    assert body["defaultRegion"] == "NOCAL"
    assert [r["key"] for r in body["regions"]] == [
        "NOCAL", "SOCAL", "FL_SE", "NE_MIDATL", "SOUTH_CENTRAL",
    ]
    # A region is only a name now. The one thing South Central used to have of
    # its own, the red/green speed toggle, became a color every ATR pin picks
    # in every region (DEV-357).
    assert all(set(r) == {"key", "label"} for r in body["regions"])
    # One filename convention, served once for the whole app. A region that
    # carried a template of its own would be a second convention waiting to
    # happen, so none of them has the field at all (DEV-354).
    assert body["defaultFilenameTemplate"] == "MAP_(Firm)_(Client Name)_(City/State)_(Dates)_v#"
    assert all("filenameTemplate" not in r for r in body["regions"])
    assert len(body["otherPinPresets"]) == 8
    # The size of the square round a TMC pin, metres a side: the browser
    # builds the square from this number and nothing else.
    assert body["studyAreaSideMeters"] == 30
    assert body["exportFormats"] == ["kmz", "kml", "csv"]
    assert body["defaultExportFormat"] == "kmz"
    assert "googleMapsApiKey" in body


def test_parse_endpoint_roundtrip(client, sample_input_kmz):
    response = client.post(
        "/api/parse",
        files={"file": ("input.kmz", sample_input_kmz, "application/octet-stream")},
    )
    assert response.status_code == 200
    body = response.json()
    assert len(body["pins"]) == 11
    assert body["pins"][0]["origName"] == "TMC-001"
    # Not the app's own file, so it arrives unclassified with its own name,
    # color and folder intact for an analyst to work from.
    assert body["pins"][0]["type"] == "SOURCE"
    assert body["pins"][0]["sourceColorKey"] == "ylw"
    assert body["pins"][0]["sourceFolder"][-1] == "TMC"
    # The file's two camera placemarks come back on their own list, so the map
    # can draw them with the icon the client gave them.
    assert [c["name"] for c in body["cameras"]] == ["CAM-001", "CAM-002"]
    assert body["cameras"][0]["sourceFolder"][-1] == "CAM"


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
         "address": "Main St, Austin, TX", "customId": "", "lat": None, "lon": None,
         "county": "", "mainStreet": "Main St", "secondaryStreet": "", "tertiaryStreet": ""}
    ]


def test_parse_csv_endpoint_reads_the_prepped_layout(client):
    """A list somebody has already put coordinates against needs no geocoding."""
    response = client.post(
        "/api/parse-csv",
        files={
            "file": (
                "locs.csv",
                b'Location,Coordinates,Custom_ID\n'
                b'W. Belleview Ave and S. Hawthorn,"39.624046, -105.027586",ABC-12345\n',
                "text/csv",
            )
        },
    )
    assert response.status_code == 200
    assert response.json()["rows"] == [
        {"street": "W. Belleview Ave and S. Hawthorn", "city": "", "state": "",
         "address": "W. Belleview Ave and S. Hawthorn", "customId": "ABC-12345",
         "lat": 39.624046, "lon": -105.027586,
         # A Location is what the place is called, not a street (DEV-366).
         "county": "", "mainStreet": "", "secondaryStreet": "", "tertiaryStreet": ""}
    ]


def test_parse_csv_endpoint_accepts_xlsx(client):
    """Pin uploads take the same workbooks the route lists do."""
    response = client.post(
        "/api/parse-csv",
        files={
            "file": (
                "locs.xlsx",
                _simple_location_xlsx(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert response.status_code == 200
    assert response.json()["rows"][0]["street"] == "Creek Rd & CR 40"


def test_parse_csv_endpoint_sends_no_metadata_for_a_plain_list(client):
    response = client.post(
        "/api/parse-csv",
        files={"file": ("locs.csv", b"Street,City,State\nMain St,Austin,TX\n", "text/csv")},
    )
    assert response.json()["metadata"] is None


def test_parse_csv_endpoint_reads_the_standard_template(client):
    """The header block comes back as metadata; only the table comes back as rows."""
    template = (
        b"Region,Florida,,,,,\n"
        b"Study Type,TMC,,,,,\n"
        b"Date,09.21.2026,,,,,\n"
        b"Client Name,Client,,,,,\n"
        b"Firm Name,Firm,,,,,\n"
        b'Email Subject,"FW: 23-072 - April Court, Newnan - turning movement counts",,,,,\n'
        b'City-State,"Newnan, GA",,,,,\n'
        b",,,,,,\n"
        b",,,,,,\n"
        b"Street,Coordinates,Beginning,End,City,State,Custom ID\n"
        b"US Alt 27 & Bridge St,null,null,null,Newnan,GA,null\n"
        b"Airport Rd & W Broad St,null,null,null,Newnan,GA,null\n"
    )
    response = client.post(
        "/api/parse-csv", files={"file": ("newnan.csv", template, "text/csv")}
    )
    assert response.status_code == 200
    body = response.json()
    assert body["metadata"] == {
        "region": "Florida",
        "regionKey": "FL_SE",
        "studyType": "TMC",
        "date": "09.21.2026",
        "clientName": "Client",
        "firmName": "Firm",
        "emailSubject": "FW: 23-072 - April Court, Newnan - turning movement counts",
        "cityState": "Newnan, GA",
    }
    assert body["rows"] == [
        {"street": "US Alt 27 & Bridge St", "city": "Newnan", "state": "GA",
         "address": "US Alt 27 & Bridge St, Newnan, GA", "customId": "",
         "lat": None, "lon": None, "county": "",
         "mainStreet": "US Alt 27", "secondaryStreet": "Bridge St", "tertiaryStreet": ""},
        {"street": "Airport Rd & W Broad St", "city": "Newnan", "state": "GA",
         "address": "Airport Rd & W Broad St, Newnan, GA", "customId": "",
         "lat": None, "lon": None, "county": "",
         "mainStreet": "Airport Rd", "secondaryStreet": "W Broad St", "tertiaryStreet": ""},
    ]


def test_parse_csv_endpoint_rejects_an_unreadable_extension(client):
    response = client.post(
        "/api/parse-csv", files={"file": ("notes.txt", b"Main St,Austin,TX\n", "text/plain")}
    )
    assert response.status_code == 422
    assert ".csv" in response.json()["detail"]


def test_parse_route_file_endpoint_splits_a_row_into_its_two_ends(client):
    response = client.post(
        "/api/parse-route-file",
        files={
            "file": (
                "routes.xlsx",
                _route_list_xlsx(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )

    assert response.status_code == 200
    assert response.json()["pairs"] == [
        {
            "beginning": {
                "street": "Creek Rd & East Dorsey Ln",
                "city": "Hyde Park",
                "state": "NY",
                "address": "Creek Rd & East Dorsey Ln, Hyde Park, NY",
                "customId": "821007",
                "lat": None,
                "lon": None,
                "county": "",
                "mainStreet": "Creek Rd",
                "secondaryStreet": "East Dorsey Ln",
                "tertiaryStreet": "",
            },
            "ending": {
                "street": "Creek Rd & NY 9G",
                "city": "Hyde Park",
                "state": "NY",
                "address": "Creek Rd & NY 9G, Hyde Park, NY",
                "customId": "821007",
                "lat": None,
                "lon": None,
                "county": "",
                "mainStreet": "Creek Rd",
                "secondaryStreet": "NY 9G",
                "tertiaryStreet": "",
            },
        }
    ]


def test_parse_route_file_endpoint_reads_the_standard_template(client):
    """Past its header block, which comes back as metadata, as from /parse-csv;
    the rows with a Beginning and an End are the routes."""
    template = _xlsx_of(
        [
            ["Region", "Florida"],
            ["Study Type", "TMC"],
            ["Date", "09.21.2026"],
            ["Client Name", "Client"],
            ["Firm Name", "FirmTest"],
            ["Email Subject", "FW: 23-072 - April Court, Newnan - turning movement counts"],
            ["City-State", "Newnan, GA"],
            [],
            [],
            [],
            ["Street", "Coordinates", "Beginning", "End", "City", "State", "Custom ID"],
            ["US Alt 27 & Bridge St", "null", "US Alt 27 & Bridge St", "US Alt 27 & April Ct",
             "Newnan", "GA", "null"],
            ["US Alt 27 & April Ct", "null", "null", "null", "Newnan", "GA", "null"],
        ]
    )
    response = client.post(
        "/api/parse-route-file",
        files={
            "file": (
                "newnan.xlsx",
                template,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert (body["metadata"]["regionKey"], body["metadata"]["firmName"]) == ("FL_SE", "FirmTest")
    assert [
        (pair["beginning"]["address"], pair["ending"]["address"]) for pair in body["pairs"]
    ] == [("US Alt 27 & Bridge St, Newnan, GA", "US Alt 27 & April Ct, Newnan, GA")]


def test_parse_route_file_endpoint_rejects_a_list_without_the_two_ends(client):
    """A location list is not a route list, and is turned away as one."""
    response = client.post(
        "/api/parse-route-file",
        files={"file": ("locs.csv", b"Street,City,State\nCreek Rd,Hyde Park,NY\n", "text/csv")},
    )
    assert response.status_code == 422
    assert "Beginning and Ending" in response.json()["detail"]


def test_generate_endpoint_returns_kmz(client):
    payload = {
        "pins": [
            {"lat": 40.6, "lon": -73.9, "origName": "A", "type": "TMC",
             "tmcDuration": "6HR", "persons": 2},
            {"lat": 40.7, "lon": -73.8, "origName": "B", "type": "ATR",
             "atrColorKey": "grn", "atrVolume": True, "atrClass": True},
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
    # The one counter in the file is doing Volume and Class, so its folder says
    # so and the pin does not have to (DEV-356). A caller that sends no folder
    # names — as this payload does — gets them worked out here, so the words
    # are never lost between the two.
    assert "<name>ATR (Volume Class)</name>" in kml
    assert "<name>ATR-001</name>" in kml
    assert "#atrPinGreen" in kml


def test_generate_endpoint_writes_each_atr_pin_in_its_own_color(client):
    """Red, green and purple, one per pin — and a pin sent by a tab opened
    before ATR colors existed (DEV-357), which says only whether speed was
    requested, still comes out the color it was showing."""
    payload = {
        "pins": [
            {"lat": 40.6, "lon": -73.9, "origName": "A", "type": "ATR", "atrColorKey": "purple"},
            {"lat": 40.7, "lon": -73.8, "origName": "B", "type": "ATR", "atrColorKey": "red"},
            {"lat": 40.8, "lon": -73.7, "origName": "C", "type": "ATR", "speedRequest": True},
            {"lat": 40.9, "lon": -73.6, "origName": "D", "type": "ATR", "speedRequest": False},
        ],
        "region": "NOCAL",
        "fileName": "My Map",
        "exportFormat": "kml",
    }
    response = client.post("/api/generate", json=payload)
    assert response.status_code == 200
    kml = response.content.decode("utf-8")
    assert '<name>ATR-001</name><styleUrl>#atrPinPurple</styleUrl>' in kml
    assert '<name>ATR-002</name><styleUrl>#atrPinRed</styleUrl>' in kml
    assert '<name>ATR-003</name><styleUrl>#atrPinGreen</styleUrl>' in kml
    assert '<name>ATR-004</name><styleUrl>#atrPinRed</styleUrl>' in kml
    assert "pushpin/purple-pushpin.png" in kml


def test_generate_endpoint_exports_an_unknown_atr_color_as_red(client):
    """A color this build has no pushpin for falls back to red rather than
    failing the whole export."""
    payload = {
        "pins": [{"lat": 40.6, "lon": -73.9, "origName": "A", "type": "ATR", "atrColorKey": "teal"}],
        "region": "NOCAL",
        "fileName": "My Map",
        "exportFormat": "kml",
    }
    response = client.post("/api/generate", json=payload)
    assert response.status_code == 200
    assert '<name>ATR-001</name><styleUrl>#atrPinRed</styleUrl>' in response.content.decode("utf-8")


def test_generate_endpoint_writes_a_dwy_pin_and_its_area_in_teal(client):
    """DEV-358: the pin in the stock white pushpin with teal multiplied in, the
    area made under it in the teal area style, both in the DWY folder."""
    payload = {
        "pins": [
            {"id": "d1", "lat": 40.6, "lon": -73.9, "origName": "A", "type": "DWY"},
            {"id": "t1", "lat": 40.7, "lon": -73.8, "origName": "B", "type": "TMC"},
        ],
        "polygons": [
            {
                "name": "Driveway",
                "color": "teal",
                # Round the DWY pin, clear of the TMC one.
                "ring": [
                    {"lat": 40.55, "lon": -73.95},
                    {"lat": 40.55, "lon": -73.85},
                    {"lat": 40.65, "lon": -73.85},
                    {"lat": 40.65, "lon": -73.95},
                ],
            }
        ],
        "studyFolders": {"DWY": "Driveways"},
        "region": "NOCAL",
        "fileName": "My Map",
        "exportFormat": "kml",
    }
    response = client.post("/api/generate", json=payload)
    assert response.status_code == 200
    kml = response.text
    assert '<Placemark id="dwy-pin-001"><name>DWY-001</name><styleUrl>#dwyPin</styleUrl>' in kml
    assert "<color>ff808000</color>" in kml
    assert "pushpin/wht-pushpin.png" in kml
    assert "<styleUrl>#mapPoly-teal</styleUrl>" in kml
    assert kml.index("<Folder><name>TMC</name>") < kml.index("<Folder><name>Driveways</name>")


def test_generate_endpoint_exports_an_unknown_area_color_in_the_usual_yellow(client):
    """A color this build has no style for falls back to the yellow every area
    is written in rather than failing the whole export."""
    payload = {
        "pins": [{"lat": 40.6, "lon": -73.9, "origName": "A", "type": "DWY"}],
        "polygons": [
            {
                "color": "magenta",
                "ring": [
                    {"lat": 40.55, "lon": -73.95},
                    {"lat": 40.55, "lon": -73.85},
                    {"lat": 40.65, "lon": -73.85},
                    {"lat": 40.65, "lon": -73.95},
                ],
            }
        ],
        "region": "NOCAL",
        "fileName": "My Map",
        "exportFormat": "kml",
    }
    response = client.post("/api/generate", json=payload)
    assert response.status_code == 200
    assert "<styleUrl>#mapPoly</styleUrl>" in response.text
    assert "mapPoly-" not in response.text


def test_generate_endpoint_carries_the_study_folder_names_through(client):
    """What the analyst called the ATR folder in Places is what the file says
    — resolved in the browser over the whole document, since this request may
    be one folder of it (DEV-356)."""
    payload = {
        "pins": [
            {"lat": 40.6, "lon": -73.9, "origName": "A", "type": "ATR",
             "nameOverride": "ATR-001", "atrVolume": True, "atrClass": True},
        ],
        "studyFolders": {"ATR": "ATR (48 Hr Volume Class)"},
        "region": "SOUTH_CENTRAL",
        "fileName": "My Map",
        "exportFormat": "kml",
    }
    response = client.post("/api/generate", json=payload)
    assert response.status_code == 200
    assert "<Folder><name>ATR (48 Hr Volume Class)</name>" in response.text
    assert "<Folder><name>ATR</name>" not in response.text


def test_generate_endpoint_returns_plain_kml_when_asked(client):
    """The same document, unzipped, under a .kml name and its own media type."""
    payload = {
        "pins": [
            {"lat": 40.6, "lon": -73.9, "origName": "A", "type": "TMC",
             "tmcDuration": "6HR", "persons": 2},
        ],
        "region": "SOUTH_CENTRAL",
        "fileName": "My Map",
        "exportFormat": "kml",
    }
    response = client.post("/api/generate", json=payload)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith(
        "application/vnd.google-earth.kml+xml"
    )
    assert "My%20Map.kml" in response.headers["content-disposition"]
    kml = response.content.decode("utf-8")
    assert kml.startswith("<?xml")
    assert "<name>TMC-001 6HR (2 PERSON)</name>" in kml


@pytest.mark.parametrize("export_format", ["kmz", "kml"])
def test_generate_names_the_download_after_the_output_filename(client, export_format):
    """The name the analyst typed, filename-safe, with the extension once.

    The template's (City/State) placeholder carries a slash, and so does a
    location typed as "Austin/TX" — left in, the attachment names a folder that
    isn't there. And a name already ending in an extension must not pick up a
    second one, whichever format is being written.
    """
    payload = {
        "pins": [{"lat": 40.6, "lon": -73.9, "origName": "A", "type": "TMC"}],
        "region": "SOUTH_CENTRAL",
        "fileName": f"MAP_Kimley_Acme_Austin/TX_2026-09-22_v2.{export_format}",
        "exportFormat": export_format,
    }
    response = client.post("/api/generate", json=payload)
    assert response.status_code == 200
    disposition = response.headers["content-disposition"]
    assert disposition.endswith(f"MAP_Kimley_Acme_Austin-TX_2026-09-22_v2.{export_format}")
    assert "%2F" not in disposition and "/" not in disposition.split("''")[-1]


def test_generate_falls_back_when_the_output_filename_is_blank(client):
    payload = {
        "pins": [{"lat": 40.6, "lon": -73.9, "origName": "A", "type": "TMC"}],
        "region": "SOUTH_CENTRAL",
        "fileName": "   ",
    }
    response = client.post("/api/generate", json=payload)
    assert response.headers["content-disposition"].endswith("Output.kmz")


def test_generate_kml_and_kmz_carry_the_same_document(client):
    """A KMZ is the KML zipped — the choice is packaging, never content."""
    payload = {
        "pins": [
            {"lat": 40.6, "lon": -73.9, "origName": "A", "type": "TMC",
             "tmcDuration": "6HR", "persons": 2},
        ],
        "region": "SOUTH_CENTRAL",
        "fileName": "Same",
    }
    zipped = client.post("/api/generate", json={**payload, "exportFormat": "kmz"})
    plain = client.post("/api/generate", json={**payload, "exportFormat": "kml"})
    with zipfile.ZipFile(io.BytesIO(zipped.content)) as archive:
        assert archive.read("doc.kml").decode("utf-8") == plain.content.decode("utf-8")


def test_generate_rejects_a_format_it_cannot_write(client):
    payload = {
        "pins": [{"lat": 40.6, "lon": -73.9, "origName": "A", "type": "TMC"}],
        "region": "SOUTH_CENTRAL",
        "exportFormat": "geojson",
    }
    assert client.post("/api/generate", json=payload).status_code == 422


def test_successful_uploads_and_downloads_are_recorded(client, sample_input_kmz):
    csv_bytes = b"Main St,Austin,TX\n"
    client.post(
        "/api/parse",
        files={"file": ("input.kmz", sample_input_kmz, "application/octet-stream")},
    )
    client.post(
        "/api/parse-csv",
        files={"file": ("locations.csv", csv_bytes, "text/csv")},
    )
    generate_response = client.post(
        "/api/generate",
        json={"pins": [{"lat": 40.6, "lon": -73.9}], "fileName": "My Map"},
    )

    records = client.activity_records
    assert [
        {key: value for key, value in record.items() if key != "file_base64"}
        for record in records
    ] == [
        {
            "filename": "input.kmz", "file_type": "KMZ",
            "action": "upload", "created_by": "Test User",
        },
        {
            "filename": "locations.csv", "file_type": "CSV",
            "action": "upload", "created_by": "Test User",
        },
        {
            "filename": "My Map.kmz", "file_type": "KMZ",
            "action": "download", "created_by": "Test User",
        },
    ]
    # The stored base64 must decode back to the exact bytes that moved.
    assert base64.b64decode(records[0]["file_base64"]) == sample_input_kmz
    assert base64.b64decode(records[1]["file_base64"]) == csv_bytes
    assert base64.b64decode(records[2]["file_base64"]) == generate_response.content


@pytest.mark.parametrize("client", [{"STORE_FILE_BASE64": "false"}], indirect=True)
def test_flag_off_records_activity_without_file_content(client):
    client.post(
        "/api/parse-csv",
        files={"file": ("locations.csv", b"Main St,Austin,TX\n", "text/csv")},
    )
    client.post(
        "/api/generate",
        json={"pins": [{"lat": 40.6, "lon": -73.9}], "fileName": "My Map"},
    )

    assert [record["filename"] for record in client.activity_records] == [
        "locations.csv",
        "My Map.kmz",
    ]
    assert all(
        record["file_base64"] is None for record in client.activity_records
    )


def test_generate_rejects_an_empty_map(client):
    assert client.post("/api/generate", json={"pins": []}).status_code == 422


def test_generate_accepts_a_map_of_nothing_but_cameras(client):
    """A job that is only equipment placements is still a map worth a file."""
    payload = {
        "pins": [],
        "cameras": [{"name": "Camera 1", "lat": 40.6, "lon": -73.9}],
        "fileName": "Cameras only",
    }
    response = client.post("/api/generate", json=payload)
    assert response.status_code == 200
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        kml = archive.read("doc.kml").decode("utf-8")
    assert "<name>Camera 1</name>" in kml
    assert "movies.png" in kml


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
