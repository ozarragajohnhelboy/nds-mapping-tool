"""The CSV export (DEV-366): every pin as one row of a table.

Not a map: no folders, no areas, no cameras or paths or icons — only the pins,
each with what is known about where it is. One row per pin of every study type,
numbered 1, 2, 3 … in the order the Places panel lists them (the order the KMZ
lists them in too; see kmz_builder.pin_document_order), under the columns in
constants.CSV_COLUMNS:

- Name is the name the pin is shown under — the one the KMZ gives it.
- Coordinates is "lat, lon", latitude first as Google Maps shows a place, each
  number exactly as stored rather than rounded.
- City, County, State and the three streets are what the pin's import said,
  with anything it left out filled in from what the browser looked up for the
  pin's coordinate (see models.Pin.place_details).
- After each street, its Direction Tag (DEV-385): what the pin's card says
  about it — see street_tags.
- Location Notes, No. of Cam and No. of Person are the card's own fields; a
  count of 0 is written as 0.

A cell with nothing to say says "null" (constants.CSV_MISSING).

Written by Python's csv module, which quotes any cell holding a comma, a quote
or a line break — so a coordinate pair and a note of several paragraphs each
stay in their own cell — and encoded as UTF-8 with a byte-order mark, which is
what makes Excel read "Peñasco" and "Côte-Saint-Luc" as themselves rather than
as the Windows code page's guess at them.
"""
import csv
import io
import re

from .constants import (
    CSV_COLUMNS,
    CSV_MISSING,
    LOCATION_DETAIL_COLUMNS,
    STREET_BETWEEN_WORD,
    STREET_POSITION_DIRECTIONS,
    STREET_POSITION_WORDS,
)
from .geometry import js_num
from .kmz_builder import pin_document_order
from .models import ExportNode, MapCamera, MapIcon, MapPath, MapPolygon, Pin
from .naming import build_names, cell_text

# A direction typed on the end of a street — "Central Ave (EW)" — which is how
# one was given before the card wrote its own (DEV-367). Mirrors
# TYPED_DIRECTION_RE in frontend/src/locationDetails.ts.
_TYPED_DIRECTION = re.compile(r"\s*\(\s*(?:N\s*[/-]?\s*S|E\s*[/-]?\s*W)\s*\)\s*$", re.IGNORECASE)


def _coordinates(pin: Pin) -> str:
    """"27.340473, -82.544736": latitude first, as stored."""
    return f"{js_num(pin.lat)}, {js_num(pin.lon)}"


def _names_a_street(street: str) -> bool:
    """Whether a street box holds a street, rather than nothing, a "null" or
    only a direction typed onto nothing."""
    return bool(_TYPED_DIRECTION.sub("", cell_text(street)).strip())


def street_tags(pin: Pin) -> tuple[str, str, str]:
    """The Main, Secondary and Tertiary St Direction Tags (DEV-385): what the
    pin's card says about each street, as its street description words it.

    A TMC's are fixed: Main St NS and Secondary St EW. An ATR's main street
    runs the way the analyst chose, and beside its secondary street goes where
    the count stands against it — "Just North of" or "Just South of" an NS
    street, "Just East of" or "Just West of" an EW one — until a tertiary
    street is added; then the count is "between" the two, and the tertiary
    street carries the direction both cross streets run in, the other way from
    the main street. A choice nobody has made, a position that does not fit
    the way the main street runs, and every street of a DWY, OTHER or
    unassigned pin, have no tag.

    A tag is the pin's setting, so it is written whether or not the street
    beside it has a name. The pin is between two streets from the press of
    "+ Tertiary St", or when its own tertiary street is named, as on the card:
    a road the lookup found near the pin is not the far end of the analyst's
    stretch. Mirrors mainDirectionOf, streetPositionOf and standsBetween in
    frontend/src/locationDetails.ts.
    """
    if pin.type == "TMC":
        return "NS", "EW", ""
    if pin.type != "ATR":
        return "", "", ""
    direction = pin.main_street_direction
    cross = "EW" if direction == "NS" else "NS"
    if pin.tertiary_street_added or _names_a_street(pin.place.tertiary_street):
        return direction, STREET_BETWEEN_WORD, cross
    position = pin.secondary_street_position
    if STREET_POSITION_DIRECTIONS.get(position) != direction:
        return direction, "", ""
    return direction, STREET_POSITION_WORDS[position], ""


def csv_rows(
    pins: list[Pin],
    polygons: list[MapPolygon] | None = None,
    cameras: list[MapCamera] | None = None,
    paths: list[MapPath] | None = None,
    icons: list[MapIcon] | None = None,
    nodes: list[ExportNode] | None = None,
    study_folders: dict[str, str] | None = None,
) -> list[list[str]]:
    """The table: the headings, then one row per pin in Places order.

    Everything that is not a pin is taken only because it can move where a pin
    is listed — a client's folder claimed by one of their paths, say — and
    never gets a row of its own.
    """
    # Over the whole list, as the KMZ names them: a pin's number is its place in
    # its type's run, whatever row it lands on here.
    names = build_names(pins)
    order = pin_document_order(pins, polygons, cameras, paths, icons, nodes, study_folders)
    rows = [list(CSV_COLUMNS)]
    for number, index in enumerate(order, start=1):
        pin = pins[index]
        place = pin.place_details()
        main_tag, secondary_tag, tertiary_tag = street_tags(pin)
        details = pin.location_details()
        cells = [
            str(number),
            names[index],
            pin.custom_id,
            _coordinates(pin),
            place.city,
            place.county,
            place.state,
            place.main_street,
            main_tag,
            place.secondary_street,
            secondary_tag,
            place.tertiary_street,
            tertiary_tag,
            *(details[heading] for heading in LOCATION_DETAIL_COLUMNS.values()),
        ]
        rows.append([cell if cell.strip() else CSV_MISSING for cell in cells])
    return rows


def build_csv(
    pins: list[Pin],
    polygons: list[MapPolygon] | None = None,
    cameras: list[MapCamera] | None = None,
    paths: list[MapPath] | None = None,
    icons: list[MapIcon] | None = None,
    nodes: list[ExportNode] | None = None,
    study_folders: dict[str, str] | None = None,
) -> bytes:
    """The CSV file, as the bytes to download."""
    buffer = io.StringIO()
    # CRLF between rows, which is what the CSV standard and Excel both expect;
    # a line break inside a note stays the plain one it was typed as, inside
    # the quotes around its cell.
    writer = csv.writer(buffer, lineterminator="\r\n")
    writer.writerows(csv_rows(pins, polygons, cameras, paths, icons, nodes, study_folders))
    return buffer.getvalue().encode("utf-8-sig")
