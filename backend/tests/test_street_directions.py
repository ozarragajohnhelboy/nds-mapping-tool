"""Study-specific street directions — DEV-385.

The browser writes a pin's street description; the backend keeps the
analyst's choices behind it — an ATR pin's main street direction and where the
count stands against its secondary street — so they come back from My Places
(test_my_places.py) and from a re-uploaded export (here). An unknown value is
settled rather than refused, the way an unknown ATR color is.

The CSV export writes those choices too, as a Direction Tag after each street,
under the headings of the client's sample sheet.
"""
import json
from xml.sax.saxutils import escape

import pytest

from app.constants import CSV_COLUMNS
from app.csv_export import csv_rows
from app.kml_io import parse_kml_text
from app.kmz_builder import build_kml
from app.models import LatLon, Pin, PlaceDetails, PlaceLookup

KML_TEMPLATE = """<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>{body}</Document></kml>"""


def app_placemark(payload: dict, name: str = "ATR-001") -> str:
    """A placemark the app wrote, carrying this metadata."""
    return (
        f"<Placemark><name>{escape(name)}</name>"
        f'<ExtendedData><Data name="ndsMappingToolPin"><value>{escape(json.dumps(payload))}'
        "</value></Data></ExtendedData>"
        "<Point><coordinates>-84.8,33.38,0</coordinates></Point></Placemark>"
    )


def test_a_new_pin_runs_ns_with_no_position_and_no_tertiary_street_added():
    pin = Pin(lat=33.38, lon=-84.8)
    assert (
        pin.main_street_direction,
        pin.secondary_street_position,
        pin.tertiary_street_added,
    ) == ("NS", "", False)


@pytest.mark.parametrize("added", ["yes", 1, None, "true"])
def test_an_added_flag_that_is_not_a_plain_boolean_is_false(added):
    pin = Pin.model_validate({"lat": 33.38, "lon": -84.8, "tertiaryStreetAdded": added})
    assert pin.tertiary_street_added is False


@pytest.mark.parametrize("direction", ["NS", "EW"])
@pytest.mark.parametrize("position", ["", "north", "south", "east", "west"])
def test_every_choice_is_taken_as_the_browser_sends_it(direction, position):
    pin = Pin.model_validate(
        {"lat": 33.38, "lon": -84.8, "type": "ATR",
         "mainStreetDirection": direction, "secondaryStreetPosition": position}
    )
    assert (pin.main_street_direction, pin.secondary_street_position) == (direction, position)
    dumped = pin.model_dump(by_alias=True)
    assert (dumped["mainStreetDirection"], dumped["secondaryStreetPosition"]) == (
        direction,
        position,
    )


@pytest.mark.parametrize("direction", ["ns", "N", "NE", "", None, 3])
def test_a_direction_this_build_does_not_know_is_ns(direction):
    pin = Pin.model_validate({"lat": 33.38, "lon": -84.8, "mainStreetDirection": direction})
    assert pin.main_street_direction == "NS"


@pytest.mark.parametrize("position", ["North", "between", "behind", None, 1])
def test_a_position_this_build_does_not_know_is_none(position):
    pin = Pin.model_validate({"lat": 33.38, "lon": -84.8, "secondaryStreetPosition": position})
    assert pin.secondary_street_position == ""


def test_the_choices_and_the_tertiary_street_survive_an_export_and_re_upload():
    pins = [
        Pin(
            lat=33.38,
            lon=-84.8,
            type="ATR",
            main_street_direction="EW",
            secondary_street_position="west",
            tertiary_street_added=True,
            place=PlaceDetails(
                main_street="Roa Rd", secondary_street="Alex Ave", tertiary_street="Roxy Ave"
            ),
        ),
        Pin(lat=33.39, lon=-84.81, type="TMC"),
    ]

    restored, _polygons, _paths, _cameras, _icons, skipped = parse_kml_text(build_kml(pins))

    # The file lists the TMC folder ahead of the ATR one.
    assert skipped == 0
    assert sorted(
        (pin.type, pin.main_street_direction, pin.secondary_street_position,
         pin.tertiary_street_added, pin.place.tertiary_street)
        for pin in restored
    ) == [("ATR", "EW", "west", True, "Roxy Ave"), ("TMC", "NS", "", False, "")]


def test_an_export_from_before_the_choices_comes_back_ns_with_no_position():
    """Metadata written before DEV-385 has neither key."""
    older = {"type": "ATR", "origName": "Older", "atrVolume": True}
    [pin], *_rest = parse_kml_text(KML_TEMPLATE.format(body=app_placemark(older)))
    assert (pin.type, pin.main_street_direction, pin.secondary_street_position) == (
        "ATR",
        "NS",
        "",
    )


def test_an_export_with_a_choice_this_build_does_not_know_still_opens():
    odd = {"type": "ATR", "mainStreetDirection": "SW", "secondaryStreetPosition": "upstream"}
    [pin], *_rest = parse_kml_text(KML_TEMPLATE.format(body=app_placemark(odd)))
    assert (pin.type, pin.main_street_direction, pin.secondary_street_position) == (
        "ATR",
        "NS",
        "",
    )


# ── The CSV export's direction tags ─────────────────────────────────────────

TAGS = ["Main St Direction Tag", "Secondary St Direction Tag", "Tertiary St Direction Tag"]
STREETS = ["Main Street", "Secondary Street", "Tertiary Street"]


def csv_row(pin: Pin) -> dict[str, str]:
    """The pin's row of the CSV export, by heading."""
    rows = csv_rows([pin])
    return dict(zip(rows[0], rows[1]))


def tags(pin: Pin) -> list[str]:
    row = csv_row(pin)
    return [row[heading] for heading in TAGS]


def streets(**named: str) -> PlaceDetails:
    return PlaceDetails(**{f"{part}_street": name for part, name in named.items()})


def test_each_street_is_followed_by_its_direction_tag():
    assert CSV_COLUMNS[7:13] == [
        "Main Street",
        "Main St Direction Tag",
        "Secondary Street",
        "Secondary St Direction Tag",
        "Tertiary Street",
        "Tertiary St Direction Tag",
    ]


def test_the_clients_sample_row():
    """ATR-001 as the client's sample sheet writes it: no streets named yet, the
    main street NS and the count Just North of the secondary street."""
    pin = Pin(
        lat=27.340473,
        lon=-82.544736,
        type="ATR",
        persons=1,
        # Given, as every pin since DEV-365 has it — without it an ATR pin's 1
        # is read as the old default and cleared (Pin._settle_person_count).
        camera_count=None,
        secondary_street_position="north",
        place=PlaceDetails(city="Newnan", county="Coweta County", state="GA"),
    )
    assert csv_rows([pin])[1] == [
        "1", "ATR-001", "null", "27.340473, -82.544736", "Newnan", "Coweta County", "GA",
        "null", "NS", "null", "Just North of", "null", "null", "null", "null", "1",
    ]


def test_a_tmc_pin_is_ns_and_ew_by_rule():
    """Whatever an ATR past left on the pin, and with a third street or none."""
    named = Pin(
        lat=33.38,
        lon=-84.8,
        type="TMC",
        main_street_direction="EW",
        secondary_street_position="east",
        place=streets(main="US Alt 27", secondary="April Court", tertiary="Bridge St"),
    )
    row = csv_row(named)
    assert [row[heading] for heading in [*STREETS, *TAGS]] == [
        "US Alt 27", "April Court", "Bridge St", "NS", "EW", "null",
    ]
    assert tags(Pin(lat=33.38, lon=-84.8, type="TMC")) == ["NS", "EW", "null"]


@pytest.mark.parametrize(
    ("direction", "position", "words"),
    [
        ("NS", "north", "Just North of"),
        ("NS", "south", "Just South of"),
        ("EW", "east", "Just East of"),
        ("EW", "west", "Just West of"),
    ],
)
def test_an_atr_pin_writes_its_direction_and_where_it_stands(direction, position, words):
    pin = Pin(
        lat=33.38,
        lon=-84.8,
        type="ATR",
        main_street_direction=direction,
        secondary_street_position=position,
        place=streets(main="Charlotte Rd", secondary="Shirley Ave"),
    )
    assert tags(pin) == [direction, words, "null"]


@pytest.mark.parametrize(
    ("direction", "position"),
    [("NS", "east"), ("NS", "west"), ("EW", "north"), ("EW", "south")],
)
def test_a_position_that_does_not_fit_the_main_street_is_not_written(direction, position):
    """North or South of an NS street, East or West of an EW one — as the card
    offers them. A choice left from before the street was turned is none."""
    pin = Pin(
        lat=33.38,
        lon=-84.8,
        type="ATR",
        main_street_direction=direction,
        secondary_street_position=position,
        place=streets(main="Charlotte Rd", secondary="Shirley Ave"),
    )
    assert tags(pin) == [direction, "null", "null"]


def test_an_atr_position_nobody_has_picked_is_null():
    pin = Pin(lat=33.38, lon=-84.8, type="ATR", place=streets(main="Charlotte Rd"))
    assert tags(pin) == ["NS", "null", "null"]


@pytest.mark.parametrize(("direction", "cross"), [("NS", "EW"), ("EW", "NS")])
def test_a_tertiary_street_puts_an_atr_pin_between_the_two(direction, cross):
    """The position picked before is kept on the pin, but the tag says between —
    as the card does — and the tertiary street runs across the main one."""
    pin = Pin(
        lat=33.38,
        lon=-84.8,
        type="ATR",
        main_street_direction=direction,
        secondary_street_position="west",
        place=streets(main="Roa Rd", secondary="Alex Ave", tertiary="Roxy Ave"),
    )
    row = csv_row(pin)
    assert [row[heading] for heading in [*STREETS, *TAGS]] == [
        "Roa Rd", "Alex Ave", "Roxy Ave", direction, "between", cross,
    ]


@pytest.mark.parametrize("tertiary", ["", "   ", "null", "(EW)"])
def test_a_tertiary_box_with_no_street_in_it_does_not(tertiary):
    pin = Pin(
        lat=33.38,
        lon=-84.8,
        type="ATR",
        secondary_street_position="north",
        place=streets(main="Roa Rd", secondary="Alex Ave", tertiary=tertiary),
    )
    assert tags(pin) == ["NS", "Just North of", "null"]


@pytest.mark.parametrize("tertiary", ["", "Roxy Ave"])
def test_pressing_add_tertiary_puts_an_atr_pin_between_the_two_named_or_not(tertiary):
    """The card's "+ Tertiary St" makes the count "between" at once, before a
    tertiary street is typed — and the tags say so, as they say NS beside a
    main street nobody has named."""
    pin = Pin(
        lat=33.38,
        lon=-84.8,
        type="ATR",
        main_street_direction="EW",
        secondary_street_position="east",
        tertiary_street_added=True,
        place=streets(main="Roa Rd", secondary="Alex Ave", tertiary=tertiary),
    )
    assert tags(pin) == ["EW", "between", "NS"]


def test_the_added_tertiary_street_counts_only_for_an_atr_pin():
    for pin_type, expected in (("TMC", ["NS", "EW", "null"]), ("DWY", ["null"] * 3)):
        pin = Pin(lat=33.38, lon=-84.8, type=pin_type, tertiary_street_added=True)
        assert tags(pin) == expected


def test_a_looked_up_third_road_does_not_put_the_pin_between_two():
    """Only the analyst's own tertiary street does, as on the card: the lookup's
    third road is written as it always was, and is only a road near the pin."""
    pin = Pin(lat=33.38, lon=-84.8, type="ATR", secondary_street_position="north")
    pin.place_lookup = PlaceLookup(
        at=LatLon(lat=33.38, lon=-84.8),
        main_street="Jackson St",
        secondary_street="Broad St",
        tertiary_street="Court Sq",
    )
    row = csv_row(pin)
    assert [row[heading] for heading in [*STREETS, *TAGS]] == [
        "Jackson St", "Broad St", "Court Sq", "NS", "Just North of", "null",
    ]


@pytest.mark.parametrize("pin_type", ["DWY", "OTHER", "SOURCE"])
def test_other_study_types_have_no_direction_tags(pin_type):
    pin = Pin(
        lat=33.38,
        lon=-84.8,
        type=pin_type,
        source_name="Client pin",
        main_street_direction="EW",
        secondary_street_position="south",
        place=streets(main="Main St", secondary="Oak Ave", tertiary="Elm St"),
    )
    assert tags(pin) == ["null", "null", "null"]
