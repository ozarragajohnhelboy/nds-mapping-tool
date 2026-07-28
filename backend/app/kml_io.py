"""File parsing: KMZ / KML uploads and CSV bulk-import rows.

Preserves the v3 macro's external-file behavior while supporting app projects:
- Every <Placemark> containing a <Point> becomes a pin (lines and folder
  structure are ignored); document order is preserved.
- Every <Polygon> outer boundary is carried through as a display-only overlay
  so uploaded study areas remain visible on the map.
- Names come from the placemark's <name>, defaulting to "Pin".
- App-generated files restore complete editor state from KML ExtendedData;
  older app exports are recovered from their stable ids, styles, and names.
- Unrecognized third-party files still start as default TMC pins so analysts
  can retag them from scratch, matching the original macro.
- CSV rows are (Street, City, State); a header row is skipped when detected.
"""
from __future__ import annotations

import csv
import io
import json
import re
import zipfile
from typing import Any

from defusedxml.ElementTree import ParseError as XmlParseError
from defusedxml.ElementTree import fromstring
from pydantic import ValidationError

from .models import CsvRow, LatLon, MapPolygon, Pin

_CSV_HEADER_RE = re.compile(r"street|city|state", re.IGNORECASE)
_APP_PIN_ID_RE = re.compile(r"^(tmc|atr|other)-pin-\d+$", re.IGNORECASE)
_GENERATED_NAME_RE = re.compile(r"^(.*)-(\d{3})(?:\s+(.*))?$")
_PERSONS_RE = re.compile(r"\s+\((\d+)\s+PERSON\)$", re.IGNORECASE)
_OTHER_STYLE_RE = re.compile(
    r"^#otherPin-(ylw|blue|grn|red|purple|pink|ltblu|wht)$",
    re.IGNORECASE,
)


class ParseError(ValueError):
    """Raised when an uploaded file cannot be parsed; message is user-facing."""


def _local(tag: str) -> str:
    """Element tag without its XML namespace ('{ns}Point' -> 'Point')."""
    return tag.rsplit("}", 1)[-1]


def _first_child_text(elem: Any, name: str) -> str | None:
    for child in elem.iter():
        if _local(child.tag) == name:
            return child.text
    return None


def _metadata_pin(
    placemark: Any,
    *,
    lat: float,
    lon: float,
    fallback_name: str,
) -> Pin | None:
    """Restore full app state from our ExtendedData payload when available."""
    for data in placemark.iter():
        if _local(data.tag) != "Data" or data.attrib.get("name") != "ndsMappingToolPin":
            continue
        value = _first_child_text(data, "value") or ""
        try:
            payload = json.loads(value)
            if not isinstance(payload, dict):
                return None
            payload["lat"] = lat
            payload["lon"] = lon
            payload.setdefault("origName", fallback_name)
            return Pin.model_validate(payload)
        except (json.JSONDecodeError, ValidationError, TypeError):
            return None
    return None


def _legacy_app_pin(
    placemark: Any,
    *,
    lat: float,
    lon: float,
    name: str,
) -> Pin | None:
    """Recover app exports created before metadata round-tripping was added."""
    placemark_id = placemark.attrib.get("id", "")
    id_match = _APP_PIN_ID_RE.fullmatch(placemark_id)
    if not id_match:
        return None

    pin_type = id_match.group(1).upper()
    style_url = (_first_child_text(placemark, "styleUrl") or "").strip()
    values: dict[str, object] = {
        "lat": lat,
        "lon": lon,
        "orig_name": name,
        "type": pin_type,
    }

    if pin_type == "ATR":
        values["speed_request"] = style_url.lower() == "#atrpingreen"
    elif pin_type == "OTHER":
        color_match = _OTHER_STYLE_RE.fullmatch(style_url)
        if color_match:
            values["other_color_key"] = color_match.group(1).lower()

    generated = _GENERATED_NAME_RE.fullmatch(name)
    if generated:
        prefix, automatic_number, tail = generated.groups()
        values["label"] = "" if prefix.upper() == pin_type else prefix

        if pin_type == "TMC":
            duration = tail or ""
            persons_match = _PERSONS_RE.search(duration)
            if persons_match:
                values["persons"] = int(persons_match.group(1))
                duration = duration[:persons_match.start()].rstrip()
            values["tmc_duration"] = duration
        elif pin_type == "ATR":
            # Old exports do not identify preset vs custom duration. Keeping
            # the final tail as a subtype reproduces the same exported name.
            values["atr_subtype_select"] = tail or ""
        else:
            values["other_suffix"] = automatic_number

    try:
        return Pin.model_validate(values)
    except ValidationError:
        return None


def _polygon_rings(placemark: Any, name: str) -> list[MapPolygon]:
    """Outer boundary of every <Polygon> in a placemark, as display overlays.

    Inner boundaries (holes) are ignored — the outer ring is what matters for
    showing an uploaded study area. A ring needs at least three valid points.
    """
    polygons: list[MapPolygon] = []
    for polygon in placemark.iter():
        if _local(polygon.tag) != "Polygon":
            continue
        # The first <coordinates> under a Polygon is its outer boundary; any
        # later ones are holes, which we deliberately skip.
        coords_text = _first_child_text(polygon, "coordinates") or ""
        ring: list[LatLon] = []
        for token in coords_text.split():
            parts = token.split(",")
            try:
                lon, lat = float(parts[0]), float(parts[1])
            except (IndexError, ValueError):
                continue
            if -180 <= lon <= 180 and -90 <= lat <= 90:
                ring.append(LatLon(lat=lat, lon=lon))
        if len(ring) >= 3:
            polygons.append(MapPolygon(name=name, ring=ring))
    return polygons


def parse_kml_text(text: str) -> tuple[list[Pin], list[MapPolygon], int]:
    """Parse Point placemarks (restoring app state) and Polygon overlays."""
    try:
        root = fromstring(text)
    except XmlParseError as exc:
        raise ParseError(f"Not a valid KML document: {exc}") from exc

    pins: list[Pin] = []
    polygons: list[MapPolygon] = []
    skipped = 0
    for placemark in root.iter():
        if _local(placemark.tag) != "Placemark":
            continue
        raw_name = (_first_child_text(placemark, "name") or "").strip()
        polygons.extend(_polygon_rings(placemark, raw_name))
        point = next(
            (el for el in placemark.iter() if _local(el.tag) == "Point"), None
        )
        if point is None:
            continue  # polygon/line placemarks are not pins
        coords_text = _first_child_text(point, "coordinates") or ""
        parts = coords_text.strip().split(",")
        try:
            lon, lat = float(parts[0]), float(parts[1])
        except (IndexError, ValueError):
            skipped += 1
            continue
        if not (-180 <= lon <= 180 and -90 <= lat <= 90):
            skipped += 1
            continue
        name = raw_name or "Pin"
        pin = _metadata_pin(
            placemark,
            lat=lat,
            lon=lon,
            fallback_name=name,
        ) or _legacy_app_pin(
            placemark,
            lat=lat,
            lon=lon,
            name=name,
        )
        pins.append(pin or Pin(lat=lat, lon=lon, orig_name=name))
    return pins, polygons, skipped


def parse_kmz_bytes(data: bytes) -> tuple[list[Pin], list[MapPolygon], int]:
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise ParseError("Not a valid KMZ archive.") from exc

    with archive:
        names = archive.namelist()
        # Google Earth always writes doc.kml; fall back to the first .kml entry.
        kml_name = "doc.kml" if "doc.kml" in names else next(
            (n for n in names if n.lower().endswith(".kml")), None
        )
        if kml_name is None:
            raise ParseError("No KML document found inside the KMZ.")
        raw = archive.read(kml_name)

    return parse_kml_text(raw.decode("utf-8-sig", errors="replace"))


def parse_upload(filename: str, data: bytes) -> tuple[list[Pin], list[MapPolygon], int]:
    """Route an uploaded KMZ/KML file by extension."""
    lower = filename.lower()
    if lower.endswith(".kmz"):
        return parse_kmz_bytes(data)
    if lower.endswith(".kml"):
        return parse_kml_text(data.decode("utf-8-sig", errors="replace"))
    raise ParseError("Unsupported file type — please use .kmz or .kml")


def parse_csv_bytes(data: bytes) -> list[CsvRow]:
    """(Street, City, State) rows; skips blank lines and a detected header row."""
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("latin-1")

    raw_rows = [
        row for row in csv.reader(io.StringIO(text))
        if any(cell.strip() for cell in row)
    ]
    if raw_rows and _CSV_HEADER_RE.search(" ".join(raw_rows[0])):
        raw_rows = raw_rows[1:]

    rows: list[CsvRow] = []
    for raw in raw_rows:
        cells = [c.strip() for c in raw[:3]] + [""] * (3 - len(raw))
        street, city, state = cells[0], cells[1], cells[2]
        if not (street or city or state):
            continue
        address = ", ".join(part for part in (street, city, state) if part)
        rows.append(CsvRow(street=street, city=city, state=state, address=address))
    return rows
