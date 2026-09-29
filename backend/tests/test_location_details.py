"""Location details on every pin — DEV-365.

Camera, Person and Location Notes, on the card of every study type: two counts
that take any whole number from 0 up, or nothing while nobody has given one,
and free-text notes kept exactly as typed. The person count is the TMC pin's old
Persons field widened to every type, so a TMC pin keeps the count it had and
still wears it in its name. These are the model's rules, the export's round
trip, the CSV export's column names, and what happens to pins saved before the
fields existed. test_my_places.py covers the sign-out round trip.
"""
import json
from xml.sax.saxutils import escape

import pytest
from pydantic import ValidationError

from app.constants import LOCATION_DETAIL_COLUMNS
from app.kml_io import parse_kml_text
from app.kmz_builder import build_kml
from app.models import Pin, SavedPin
from app.naming import build_names

KML_TEMPLATE = """<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>{body}</Document></kml>"""

NOTES = 'Gate code 4471 — ask for "Sam" at the office.\n\nPark on the east side & walk in.\n'


def app_placemark(payload: dict, name: str = "Pin") -> str:
    """A placemark the app wrote, carrying this metadata."""
    return (
        f"<Placemark><name>{escape(name)}</name>"
        f'<ExtendedData><Data name="ndsMappingToolPin"><value>{escape(json.dumps(payload))}'
        "</value></Data></ExtendedData>"
        "<Point><coordinates>-73.2,40.2,0</coordinates></Point></Placemark>"
    )


# ── The fields ──────────────────────────────────────────────────────────────


def test_a_new_pin_has_no_counts_and_no_notes():
    pin = Pin(lat=40.0, lon=-73.0)
    assert (pin.camera_count, pin.persons, pin.location_notes) == (None, None, "")


@pytest.mark.parametrize("pin_type", ["TMC", "ATR", "DWY", "OTHER", "SOURCE"])
def test_every_type_takes_both_counts_and_notes(pin_type):
    pin = Pin.model_validate(
        {"lat": 40.0, "lon": -73.0, "type": pin_type,
         "cameraCount": 2, "persons": 3, "locationNotes": NOTES}
    )
    assert (pin.camera_count, pin.persons, pin.location_notes) == (2, 3, NOTES)


def test_zero_is_a_count():
    pin = Pin(lat=40.0, lon=-73.0, type="ATR", camera_count=0, persons=0)
    assert (pin.camera_count, pin.persons) == (0, 0)


@pytest.mark.parametrize("field", ["cameraCount", "persons"])
@pytest.mark.parametrize("value", [-1, 1.5, "two", "1.5"])
def test_a_count_is_a_whole_number_of_zero_or_more(field, value):
    with pytest.raises(ValidationError):
        Pin.model_validate({"lat": 40.0, "lon": -73.0, field: value})


def test_the_notes_are_kept_exactly_as_typed():
    long_notes = (NOTES * 200).rstrip("\n")
    assert Pin(lat=40.0, lon=-73.0, location_notes=long_notes).location_notes == long_notes


# ── The name ────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(("persons", "name"), [
    (None, "TMC-001 6HR"),
    (0, "TMC-001 6HR"),
    (1, "TMC-001 6HR"),
    (2, "TMC-001 6HR"),
    (5, "TMC-001 6HR"),
])
def test_a_tmc_pin_is_not_named_for_its_person_count(persons, name):
    pin = Pin(lat=40.0, lon=-73.0, type="TMC", tmc_duration="6HR", persons=persons)
    assert build_names([pin]) == [name]


@pytest.mark.parametrize("pin_type", ["ATR", "DWY", "OTHER"])
def test_no_other_type_is_named_for_its_counts(pin_type):
    pin = Pin(lat=40.0, lon=-73.0, type=pin_type, persons=4, camera_count=2,
              location_notes="Busy")
    assert build_names([pin]) == [f"{pin_type}-001"]


def test_the_camera_count_and_notes_never_reach_a_tmc_name():
    pin = Pin(lat=40.0, lon=-73.0, type="TMC", camera_count=3, location_notes="Busy")
    assert build_names([pin]) == ["TMC-001"]


# ── The export's round trip ─────────────────────────────────────────────────


def test_the_details_come_back_from_an_exported_file():
    pins = [
        Pin(lat=40.1, lon=-73.1, type="TMC", persons=2, camera_count=1,
            location_notes=NOTES),
        Pin(lat=40.2, lon=-73.2, type="ATR", persons=0, camera_count=0),
        Pin(lat=40.3, lon=-73.3, type="DWY", camera_count=4,
            location_notes="Two driveways <north & south>"),
        Pin(lat=40.4, lon=-73.4, type="OTHER", persons=1),
    ]
    restored, _polygons, _paths, _cameras, _icons, skipped = parse_kml_text(build_kml(pins))
    assert skipped == 0
    assert [pin.model_dump() for pin in restored] == [pin.model_dump() for pin in pins]


def test_the_notes_stay_out_of_the_clients_description():
    """The notes are the analyst's. Only the uploaded file's own note is written
    where Google Earth shows it."""
    kml = build_kml([Pin(lat=40.0, lon=-73.0, location_notes="Internal only")])
    assert "<description>" not in kml


# ── Pins saved before the fields existed ────────────────────────────────────
# Every pin used to store a person count — the 1 it was made with — but only a
# TMC pin had a field for it. That 1 is not a count anybody gave an ATR, DWY,
# OTHER or unassigned pin, so it is cleared; a TMC pin's count is kept.


@pytest.mark.parametrize(("pin_type", "stored", "persons"), [
    ("TMC", 1, 1),
    ("TMC", 3, 3),
    ("ATR", 1, None),
    ("DWY", 1, None),
    ("OTHER", 1, None),
    ("SOURCE", 1, None),
])
def test_an_older_export_keeps_only_a_tmc_pins_person_count(pin_type, stored, persons):
    body = app_placemark({"type": pin_type, "origName": "Main & 3rd", "persons": stored})
    pins, *_ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert (pins[0].type, pins[0].persons) == (pin_type, persons)
    assert (pins[0].camera_count, pins[0].location_notes) == (None, "")


def test_a_count_of_one_given_since_is_kept_on_every_type():
    """A pin that has a camera count was saved with these fields, so its person
    count was the analyst's, whatever its type."""
    pin = SavedPin.model_validate(
        {"lat": 40.0, "lon": -73.0, "type": "ATR", "persons": 1, "cameraCount": None}
    )
    assert pin.persons == 1


def test_an_older_count_other_than_the_default_is_left_alone():
    """Only the 1 every pin was made with is known to mean nothing."""
    pin = Pin.model_validate({"lat": 40.0, "lon": -73.0, "type": "ATR", "persons": 2})
    assert pin.persons == 2


# ── The CSV export's columns ────────────────────────────────────────────────


def test_the_csv_columns_are_named_for_the_export():
    # In the order the CSV export writes them (DEV-366), named as the client's
    # sample sheet names them (DEV-385).
    assert list(LOCATION_DETAIL_COLUMNS.values()) == [
        "Location Notes",
        "No. of Cam",
        "No. of Person",
    ]
    assert set(LOCATION_DETAIL_COLUMNS) <= set(Pin.model_fields)


def test_each_pin_supplies_its_own_cells():
    pins = [
        Pin(lat=40.0, lon=-73.0, type="TMC", camera_count=2, persons=3, location_notes=NOTES),
        Pin(lat=40.1, lon=-73.1, type="ATR", camera_count=0, persons=0),
        Pin(lat=40.2, lon=-73.2, type="DWY"),
    ]
    assert [pin.location_details() for pin in pins] == [
        {"No. of Cam": "2", "No. of Person": "3", "Location Notes": NOTES},
        {"No. of Cam": "0", "No. of Person": "0", "Location Notes": ""},
        # Nothing given is an empty cell, not a count of none.
        {"No. of Cam": "", "No. of Person": "", "Location Notes": ""},
    ]
