"""The CSV export — DEV-366.

A third export format beside KMZ and KML: one row per pin, of every study type,
numbered in the order the Places panel lists them, under the columns the client
asked for, with "null" in every cell that has nothing to say. Where a pin is,
in words, is what its import said, with the blanks filled from what the browser
looked up for its coordinate — and only a lookup for where the pin is now.

Also here: the location-list import keeping those words on its rows, since that
is where "what the import said" comes from.
"""
import csv
import io

import pytest
from fastapi.testclient import TestClient

from app import ntlm_sso, routes
from app.config import get_settings
from app.constants import CSV_COLUMNS
from app.csv_export import build_csv, csv_rows
from app.kml_io import parse_csv_bytes, parse_kml_text, parse_route_file
from app.kmz_builder import build_kml
from app.main import create_app
from app.models import (
    ExportCamera,
    ExportIcon,
    ExportNode,
    ExportPath,
    ExportPin,
    ExportPolygon,
    LatLon,
    Pin,
    PlaceDetails,
    PlaceLookup,
    SavedPin,
)

from conftest import TEST_JWT_SECRET, auth_header

# As the client's sample sheet heads them — each street with its direction tag
# after it since DEV-385, which also took the "s" off "No. of Cams".
HEADINGS = [
    "Order",
    "Name",
    "Custom ID",
    "Coordinates",
    "City",
    "County",
    "State",
    "Main Street",
    "Main St Direction Tag",
    "Secondary Street",
    "Secondary St Direction Tag",
    "Tertiary Street",
    "Tertiary St Direction Tag",
    "Location Notes",
    "No. of Cam",
    "No. of Person",
]

# Where a pin is, in words: what its import said, filled in by its lookup.
PLACE = ["City", "County", "State", "Main Street", "Secondary Street", "Tertiary Street"]
STREETS = PLACE[3:]
TAGS = ["Main St Direction Tag", "Secondary St Direction Tag", "Tertiary St Direction Tag"]

NOTES = 'Gate code 4471, ask for "Sam".\nPark on the east side.'


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("USAGE_LOG_PATH", str(tmp_path / "usage.jsonl"))
    monkeypatch.setenv("JWT_SECRET", TEST_JWT_SECRET)
    monkeypatch.setattr(ntlm_sso, "resolve_created_by_display_name", lambda _user: None)
    activity_records = []
    monkeypatch.setattr(
        routes, "record_file_activity", lambda **record: activity_records.append(record)
    )
    get_settings.cache_clear()
    test_client = TestClient(create_app(), headers=auth_header())
    test_client.activity_records = activity_records
    yield test_client
    get_settings.cache_clear()


def read_csv(content: bytes) -> list[list[str]]:
    """The table a spreadsheet would show for these bytes."""
    return list(csv.reader(io.StringIO(content.decode("utf-8-sig"), newline="")))


def by_heading(rows: list[list[str]]) -> list[dict[str, str]]:
    return [dict(zip(rows[0], row)) for row in rows[1:]]


def looked_up(pin: Pin, **found: str) -> PlaceLookup:
    """A lookup made for where `pin` stands."""
    return PlaceLookup(at=LatLon(lat=pin.lat, lon=pin.lon), **found)


# ── The columns ─────────────────────────────────────────────────────────────


def test_the_columns_are_the_clients_in_their_order():
    assert CSV_COLUMNS == HEADINGS
    assert csv_rows([Pin(lat=40.0, lon=-73.0)])[0] == HEADINGS


# ── One row per pin ─────────────────────────────────────────────────────────


def test_every_pin_of_every_type_gets_one_row_and_nothing_else_does():
    pins = [
        ExportPin(id="t", lat=40.1, lon=-73.1, type="TMC"),
        ExportPin(id="a", lat=40.2, lon=-73.2, type="ATR"),
        ExportPin(id="d", lat=40.3, lon=-73.3, type="DWY"),
        ExportPin(id="o", lat=40.4, lon=-73.4, type="OTHER"),
        ExportPin(id="s", lat=40.5, lon=-73.5, type="SOURCE", source_name="Client pin"),
    ]
    square = [LatLon(lat=40.0, lon=-73.2), LatLon(lat=40.2, lon=-73.2), LatLon(lat=40.2, lon=-73.0)]
    rows = csv_rows(
        pins,
        polygons=[ExportPolygon(ring=square, pin_id="t"), ExportPolygon(ring=square)],
        cameras=[ExportCamera(name="CAM-001", lat=40.1, lon=-73.1)],
        paths=[ExportPath(points=[LatLon(lat=40.1, lon=-73.1), LatLon(lat=40.2, lon=-73.2)])],
        icons=[ExportIcon(name="Car", lat=40.1, lon=-73.1)],
        nodes=[ExportNode(key="f1", name="A folder")],
    )
    assert len(rows) == 1 + len(pins)
    assert sorted(row[1] for row in rows[1:]) == sorted(
        ["TMC-001", "ATR-001", "DWY-001", "OTHER-001", "Client pin"]
    )


def test_rows_are_numbered_from_one_in_the_order_places_lists_the_pins():
    """Places — like the KMZ — files the app's pins in TMC, ATR, DWY, OTHER
    folders in that order, whatever order they were made in, and puts a
    client's own folders ahead of those."""
    pins = [
        Pin(lat=40.1, lon=-73.1, type="OTHER"),
        Pin(lat=40.2, lon=-73.2, type="ATR"),
        Pin(lat=40.3, lon=-73.3, type="TMC"),
        Pin(lat=40.4, lon=-73.4, type="DWY"),
        Pin(lat=40.5, lon=-73.5, type="TMC"),
        Pin(lat=40.6, lon=-73.6, type="SOURCE", source_name="North 1", source_folder=["North"]),
    ]
    rows = csv_rows(pins)
    assert [(row[0], row[1]) for row in rows[1:]] == [
        ("1", "North 1"),
        ("2", "TMC-001"),
        ("3", "TMC-002"),
        ("4", "ATR-001"),
        ("5", "DWY-001"),
        ("6", "OTHER-001"),
    ]


def test_the_order_is_the_one_the_kml_writes_the_pins_in():
    pins = [
        ExportPin(id="1", lat=40.1, lon=-73.1, type="ATR", container="inner"),
        ExportPin(id="2", lat=40.2, lon=-73.2, type="TMC", container="outer"),
        ExportPin(id="3", lat=40.3, lon=-73.3, type="TMC"),
        ExportPin(id="4", lat=40.4, lon=-73.4, type="OTHER", container="outer"),
    ]
    nodes = [
        ExportNode(key="outer", name="Outer"),
        ExportNode(key="inner", name="Inner", parent="outer"),
    ]
    kml = build_kml(pins, nodes=nodes)
    in_kml = sorted(range(len(pins)), key=lambda i: kml.index(f'<Placemark id="{placemark_id(pins, i)}">'))
    names = [row[1] for row in csv_rows(pins, nodes=nodes)[1:]]
    kml_names = ["ATR-001", "TMC-001", "TMC-002", "OTHER-001"]
    assert names == [kml_names[i] for i in in_kml]
    # The document's own pin first, then the outer folder's, then the folder
    # inside it: a folder's own rows ahead of the folders inside it.
    assert names == ["TMC-002", "TMC-001", "OTHER-001", "ATR-001"]


def placemark_id(pins: list[Pin], index: int) -> str:
    prefix = {"TMC": "tmc-pin", "ATR": "atr-pin", "DWY": "dwy-pin", "OTHER": "other-pin"}
    number = sum(1 for pin in pins[: index + 1] if pin.type == pins[index].type)
    return f"{prefix[pins[index].type]}-{number:03d}"


# ── Name, Custom ID, Coordinates ────────────────────────────────────────────


def test_the_name_is_the_one_the_pin_is_shown_under_and_the_custom_id_its_own():
    pins = [
        Pin(lat=40.1, lon=-73.1, type="TMC", custom_id="ABC-12345", tmc_duration="6HR"),
        Pin(lat=40.2, lon=-73.2, type="TMC", name_override="Main & 3rd"),
    ]
    rows = by_heading(csv_rows(pins))
    assert (rows[0]["Name"], rows[0]["Custom ID"]) == ("TMC-001 ABC-12345 6HR", "ABC-12345")
    assert (rows[1]["Name"], rows[1]["Custom ID"]) == ("Main & 3rd", "null")


def test_coordinates_are_latitude_then_longitude_as_stored():
    pins = [
        Pin(lat=27.340473, lon=-82.544736),
        Pin(lat=33.38012345678901, lon=-84.79987654321),
        Pin(lat=40.0, lon=-73.0),
    ]
    assert [row["Coordinates"] for row in by_heading(csv_rows(pins))] == [
        "27.340473, -82.544736",
        "33.38012345678901, -84.79987654321",
        "40, -73",
    ]


# ── Where the pin is, in words ──────────────────────────────────────────────


def test_what_the_import_said_is_what_is_written():
    pin = Pin(
        lat=33.38,
        lon=-84.80,
        place=PlaceDetails(
            city="Newnan", county="Coweta County", state="GA",
            main_street="US Alt 27", secondary_street="Bridge St",
        ),
    )
    row = by_heading(csv_rows([pin]))[0]
    assert [row[h] for h in PLACE] == [
        "Newnan", "Coweta County", "GA", "US Alt 27", "Bridge St", "null",
    ]


def test_a_lookup_fills_in_only_what_the_import_left_blank():
    pin = Pin(lat=33.38, lon=-84.80, place=PlaceDetails(city="Newnan", state="GA"))
    pin.place_lookup = looked_up(
        pin, city="Newnan City", county="Coweta County", state="Georgia", main_street="Jackson St"
    )
    row = by_heading(csv_rows([pin]))[0]
    assert [row[h] for h in PLACE] == [
        "Newnan", "Coweta County", "GA", "Jackson St", "null", "null",
    ]


def test_a_pin_placed_by_its_coordinates_alone_is_described_by_its_lookup():
    pin = Pin(lat=33.38, lon=-84.80)
    pin.place_lookup = looked_up(
        pin, city="Newnan", county="Coweta County", state="GA",
        main_street="Jackson St", secondary_street="Broad St",
    )
    row = by_heading(csv_rows([pin]))[0]
    assert [row[h] for h in PLACE] == [
        "Newnan", "Coweta County", "GA", "Jackson St", "Broad St", "null",
    ]


def test_the_streets_come_from_the_import_or_the_lookup_never_both():
    pin = Pin(lat=33.38, lon=-84.80, place=PlaceDetails(main_street="Broad St"))
    pin.place_lookup = looked_up(pin, main_street="Jackson St", secondary_street="Broad St")
    row = by_heading(csv_rows([pin]))[0]
    assert [row[h] for h in STREETS] == ["Broad St", "null", "null"]


def test_a_lookup_for_where_the_pin_used_to_be_is_not_used():
    pin = Pin(lat=33.38, lon=-84.80, place=PlaceDetails(state="GA"))
    pin.place_lookup = PlaceLookup(
        at=LatLon(lat=33.30, lon=-84.80), city="Somewhere else", county="Other County"
    )
    row = by_heading(csv_rows([pin]))[0]
    assert [row[h] for h in PLACE[:3]] == ["null", "null", "GA"]


def test_a_pin_nobody_knows_anything_about_is_null_throughout():
    """All but a TMC's two direction tags, which are its by rule (DEV-385)."""
    row = by_heading(csv_rows([Pin(lat=40.0, lon=-73.0)]))[0]
    assert [row[h] for h in HEADINGS[4:] if h not in TAGS] == ["null"] * 9
    assert [row[h] for h in TAGS] == ["NS", "EW", "null"]


# ── Notes and counts ────────────────────────────────────────────────────────


def test_notes_and_counts_are_the_cards_own_and_zero_is_a_count():
    pins = [
        Pin(lat=40.1, lon=-73.1, location_notes=NOTES, camera_count=2, persons=3),
        Pin(lat=40.2, lon=-73.2, type="ATR", camera_count=0, persons=0),
        Pin(lat=40.3, lon=-73.3, type="DWY"),
    ]
    rows = by_heading(csv_rows(pins))
    assert [(r["Location Notes"], r["No. of Cam"], r["No. of Person"]) for r in rows] == [
        (NOTES, "2", "3"),
        ("null", "0", "0"),
        ("null", "null", "null"),
    ]


# ── The file ────────────────────────────────────────────────────────────────


def test_commas_quotes_and_line_breaks_stay_in_their_own_cells():
    pin = Pin(
        lat=27.340473,
        lon=-82.544736,
        custom_id='ID "7", east',
        location_notes=NOTES,
        place=PlaceDetails(city="Newnan, GA"),
    )
    rows = read_csv(build_csv([pin]))
    assert len(rows) == 2
    assert all(len(row) == len(HEADINGS) for row in rows)
    row = dict(zip(rows[0], rows[1]))
    assert row["Coordinates"] == "27.340473, -82.544736"
    assert row["Custom ID"] == 'ID "7", east'
    assert row["Location Notes"] == NOTES
    assert row["City"] == "Newnan, GA"


def test_the_file_is_utf8_with_a_byte_order_mark_for_excel():
    pin = Pin(
        lat=36.0,
        lon=-105.6,
        location_notes="Señal en la esquina — 北口",
        place=PlaceDetails(city="Peñasco", county="Taos County", state="NM"),
    )
    content = build_csv([pin])
    assert content.startswith(b"\xef\xbb\xbf")
    row = dict(zip(*read_csv(content)))
    assert (row["City"], row["Location Notes"]) == ("Peñasco", "Señal en la esquina — 北口")


def test_rows_end_in_crlf():
    assert build_csv([Pin(lat=40.0, lon=-73.0)]).decode("utf-8-sig").count("\r\n") == 2


# ── The endpoint ────────────────────────────────────────────────────────────


def test_generate_writes_a_csv_under_the_output_filename(client):
    payload = {
        "pins": [
            {"lat": 27.340473, "lon": -82.544736, "type": "TMC", "nameOverride": "TMC-004",
             "persons": 1, "place": {"city": "Newnan", "county": "Coweta County", "state": "GA"}},
            {"lat": 40.2, "lon": -73.2, "type": "ATR", "customId": "821007"},
        ],
        "region": "FL_SE",
        "fileName": "MAP_Firm_Client_Newnan/GA_09.24.2026_v1.kmz",
        "exportFormat": "csv",
    }
    response = client.post("/api/generate", json=payload)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert response.headers["content-disposition"].endswith(
        "MAP_Firm_Client_Newnan-GA_09.24.2026_v1.csv"
    )
    rows = read_csv(response.content)
    assert rows[0] == HEADINGS
    assert rows[1] == [
        "1", "TMC-004", "null", "27.340473, -82.544736", "Newnan", "Coweta County", "GA",
        "null", "NS", "null", "EW", "null", "null", "null", "null", "1",
    ]
    assert rows[2][:3] == ["2", "ATR-001 821007", "821007"]
    assert client.activity_records[-1]["file_type"] == "CSV"
    assert client.activity_records[-1]["filename"] == "MAP_Firm_Client_Newnan-GA_09.24.2026_v1.csv"


def test_generate_refuses_a_csv_of_no_pins(client):
    payload = {
        "pins": [],
        "cameras": [{"name": "CAM-001", "lat": 40.0, "lon": -73.0}],
        "region": "NOCAL",
        "exportFormat": "csv",
    }
    response = client.post("/api/generate", json=payload)
    assert response.status_code == 422
    assert "no pins" in response.json()["detail"]


# ── Where the words come from: the import ───────────────────────────────────


def test_a_street_cell_names_the_streets():
    rows = parse_csv_bytes(
        b"Street,City,State\n"
        b"US Alt 27 & Bridge St,Newnan,GA\n"
        b"Main St @ Oak Ave & 3rd St & 4th St,Newnan,GA\n"
        b"SR 16/US 29,Newnan,GA\n"
    )
    assert [(r.main_street, r.secondary_street, r.tertiary_street) for r in rows] == [
        ("US Alt 27", "Bridge St", ""),
        ("Main St", "Oak Ave", "3rd St & 4th St"),
        ("SR 16/US 29", "", ""),
    ]
    assert [(r.city, r.state, r.county) for r in rows] == [("Newnan", "GA", "")] * 3


def test_a_location_is_a_name_not_a_street():
    rows = parse_csv_bytes(b'Location,Coordinates\nSite 4,"33.38, -84.80"\n')
    assert (rows[0].street, rows[0].main_street) == ("Site 4", "")


def test_a_list_may_name_its_county_and_streets_column_by_column():
    rows = parse_csv_bytes(
        b"Main Street,Secondary Street,Tertiary Street,City,County,State\n"
        b"Jackson St,Broad St,null,Newnan,Coweta County,GA\n"
    )
    row = rows[0]
    assert (row.main_street, row.secondary_street, row.tertiary_street) == (
        "Jackson St", "Broad St", ""
    )
    assert (row.city, row.county, row.state) == ("Newnan", "Coweta County", "GA")
    # Named and geocoded as the junction its columns make.
    assert row.address == "Jackson St & Broad St, Newnan, GA"


def test_an_exported_csv_reads_back_as_a_location_list():
    pin = Pin(
        lat=33.38,
        lon=-84.8,
        custom_id="821007",
        place=PlaceDetails(
            city="Newnan", county="Coweta County", state="GA",
            main_street="Jackson St", secondary_street="Broad St",
        ),
    )
    rows = parse_csv_bytes(build_csv([pin, Pin(lat=40.0, lon=-73.0)]))
    assert [(r.lat, r.lon, r.custom_id) for r in rows] == [(33.38, -84.8, "821007"), (40.0, -73.0, "")]
    assert (rows[0].city, rows[0].county, rows[0].state) == ("Newnan", "Coweta County", "GA")
    assert (rows[0].main_street, rows[0].secondary_street) == ("Jackson St", "Broad St")
    # "null" is read as the empty cell it stands for.
    assert (rows[1].city, rows[1].main_street) == ("", "")


def test_each_end_of_a_route_names_its_road_and_cross_street():
    route_file = parse_route_file(
        "routes.csv",
        b"Main Road,Beginning,Ending,City,State\nCreek Rd,East Dorsey Ln,NY 9G,Hyde Park,NY\n",
    )
    pair = route_file.pairs[0]
    assert (pair.beginning.main_street, pair.beginning.secondary_street) == ("Creek Rd", "East Dorsey Ln")
    assert (pair.ending.main_street, pair.ending.secondary_street) == ("Creek Rd", "NY 9G")


# ── Kept with the pin ───────────────────────────────────────────────────────


def test_the_words_and_the_lookup_come_back_from_an_exported_file():
    pin = Pin(lat=33.38, lon=-84.8, place=PlaceDetails(city="Newnan", main_street="Jackson St"))
    pin.place_lookup = looked_up(pin, county="Coweta County", state="GA")
    restored, *_ = parse_kml_text(build_kml([pin]))
    assert restored[0].model_dump() == pin.model_dump()
    assert restored[0].place_details() == pin.place_details()


def test_a_saved_pin_keeps_them_and_one_saved_before_has_none():
    saved = SavedPin.model_validate(
        {
            "lat": 33.38,
            "lon": -84.8,
            "place": {"city": "Newnan", "mainStreet": "Jackson St"},
            "placeLookup": {"at": {"lat": 33.38, "lon": -84.8}, "county": "Coweta County"},
        }
    )
    assert saved.place_details() == PlaceDetails(
        city="Newnan", county="Coweta County", main_street="Jackson St"
    )
    older = SavedPin.model_validate({"lat": 33.38, "lon": -84.8})
    assert (older.place, older.place_lookup) == (PlaceDetails(), None)
