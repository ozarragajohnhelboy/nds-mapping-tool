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
- Location Notes, No. of Cams and No. of Person are the card's own fields; a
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

from .constants import CSV_COLUMNS, CSV_MISSING, LOCATION_DETAIL_COLUMNS
from .geometry import js_num
from .kmz_builder import pin_document_order
from .models import ExportNode, MapCamera, MapIcon, MapPath, MapPolygon, Pin
from .naming import build_names


def _coordinates(pin: Pin) -> str:
    """"27.340473, -82.544736": latitude first, as stored."""
    return f"{js_num(pin.lat)}, {js_num(pin.lon)}"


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
            place.secondary_street,
            place.tertiary_street,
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
