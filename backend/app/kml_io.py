"""File parsing: KMZ / KML uploads and CSV bulk-import rows.

- Every <Placemark> containing a <Point> becomes a pin; document order is
  preserved.
- Every <Polygon> outer boundary is carried through as an editable overlay so
  uploaded study areas remain visible on the map, and every <LineString> as an
  editable path, keeping the folder it sat in.
- A point wearing Google Earth's stock movie-camera icon comes back as a camera
  rather than a pin, whether the app wrote it or somebody placed it in Google
  Earth Pro from the Icon picker. It keeps the folder it sat in, so a client
  who files their cameras under "CAM" gets that folder back on export.
- Names come from the placemark's <name>, defaulting to "Pin".
- App-generated files restore complete editor state from KML ExtendedData;
  older app exports are recovered from their stable ids, styles, and names.
- Anything else is a client's own file, and comes in as SOURCE pins: the
  placemark keeps its name, its pushpin color, its <description> and the folder
  it sat in, so an untouched import exports as the document it arrived as. An
  analyst assigns the study type (and with it the app's naming) per pin.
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

from .constants import CAMERA_MARKER
from .models import CsvRow, LatLon, MapCamera, MapPath, MapPolygon, Pin

_CSV_HEADER_RE = re.compile(r"street|city|state", re.IGNORECASE)
_APP_PIN_ID_RE = re.compile(r"^(tmc|atr|other)-pin-\d+$", re.IGNORECASE)
_GENERATED_NAME_RE = re.compile(r"^(.*)-(\d{3})(?:\s+(.*))?$")
_PERSONS_RE = re.compile(r"\s+\((\d+)\s+PERSON\)$", re.IGNORECASE)
_OTHER_STYLE_RE = re.compile(
    r"^#otherPin-(ylw|blue|grn|red|purple|pink|ltblu|wht)$",
    re.IGNORECASE,
)
# Google Earth's stock icons name their color in the file name
# (".../pushpin/red-pushpin.png"). Reading that token back is what lets an
# imported pin keep the color the client gave it; an icon we can't place leaves
# the key blank and the pin falls back to the app's default marker.
_ICON_COLOR_RE = re.compile(
    r"/(ylw|yellow|blue|blu|grn|green|red|purple|pink|ltblu|wht|white)[-_]",
    re.IGNORECASE,
)
_ICON_COLOR_ALIASES = {"yellow": "ylw", "blu": "blue", "green": "grn", "white": "wht"}
# Google Earth's stock movie-camera shape. Matching the icon (not only our own
# ExtendedData) is what lets a camera the client placed in Google Earth Pro come
# in as a camera here.
_CAMERA_ICON_RE = re.compile(r"/movies\.png(?:$|[?#])", re.IGNORECASE)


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


def _direct_child_text(elem: Any, name: str) -> str | None:
    """Text of a direct child only.

    Needed wherever a container can hold elements of the same name deeper down:
    a <Folder> with no <name> of its own must not borrow the first placemark's.
    """
    for child in elem:
        if _local(child.tag) == name:
            return child.text
    return None


def _icon_color_key(href: str) -> str:
    """Stock pushpin color key in an icon URL ('red-pushpin.png' -> 'red')."""
    match = _ICON_COLOR_RE.search(href)
    if not match:
        return ""
    token = match.group(1).lower()
    return _ICON_COLOR_ALIASES.get(token, token)


def _style_icons(root: Any) -> dict[str, str]:
    """Icon href of every <Style> id, with <StyleMap> ids resolved to their own.

    Google Earth almost never points a placemark straight at a <Style>: it
    writes a <StyleMap> pairing a normal and a highlight style and references
    that. Following the 'normal' pair is what makes the client's colors legible.
    """
    icons: dict[str, str] = {}
    style_maps: dict[str, str] = {}
    for elem in root.iter():
        style_id = elem.attrib.get("id", "")
        if not style_id:
            continue
        tag = _local(elem.tag)
        if tag == "Style":
            icon = next(
                (e for e in elem.iter() if _local(e.tag) == "IconStyle"), None
            )
            href = (_first_child_text(icon, "href") or "").strip() if icon is not None else ""
            if href:
                icons[style_id] = href
        elif tag == "StyleMap":
            for pair in elem.iter():
                if _local(pair.tag) != "Pair":
                    continue
                if (_direct_child_text(pair, "key") or "").strip() == "normal":
                    target = (_direct_child_text(pair, "styleUrl") or "").strip()
                    if target:
                        style_maps[style_id] = target.lstrip("#")

    for map_id, target in style_maps.items():
        # A map can point at another map. Walking the chain (and refusing to
        # revisit an id) keeps a self-referential file from spinning.
        seen = {map_id}
        while target in style_maps and target not in seen:
            seen.add(target)
            target = style_maps[target]
        if target in icons:
            icons[map_id] = icons[target]
    return icons


def _placemark_icon_href(placemark: Any, icons: dict[str, str]) -> str:
    """The icon this placemark actually draws with — inline style or shared id."""
    inline = next(
        (e for e in placemark.iter() if _local(e.tag) == "IconStyle"), None
    )
    if inline is not None:
        href = _first_child_text(inline, "href") or ""
        if href.strip():
            return href.strip()
    style_url = (_direct_child_text(placemark, "styleUrl") or "").strip()
    return icons.get(style_url.lstrip("#"), "")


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
            # An export from before source names were stored still carries the
            # client's name on the placemark. Reading it back as one keeps the
            # promise that classifying a client's pin never renames it.
            if payload.get("type") == "SOURCE" and "sourceName" not in payload:
                payload["sourceName"] = fallback_name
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


def _is_camera(placemark: Any, icon_href: str) -> bool:
    """Whether this point placemark is a camera rather than a study location.

    Two ways in, because a camera can be marked in either program. Our own
    export says so in ExtendedData; anything else is judged by its icon, since
    a client who picked the movie camera out of Google Earth's own Icon picker
    has already said what that point is. Reading their cameras as cameras is
    what lets the app show them, and re-export them still wearing the icon
    rather than downgraded to a plain pushpin.
    """
    if any(
        _local(data.tag) == "Data" and data.attrib.get("name") == CAMERA_MARKER
        for data in placemark.iter()
    ):
        return True
    return bool(_CAMERA_ICON_RE.search(icon_href))


def _coordinates(text: str) -> list[LatLon]:
    """The "lon,lat,alt lon,lat,alt …" of a <coordinates> element, as points."""
    points: list[LatLon] = []
    for token in (text or "").split():
        parts = token.split(",")
        try:
            lon, lat = float(parts[0]), float(parts[1])
        except (IndexError, ValueError):
            continue
        if -180 <= lon <= 180 and -90 <= lat <= 90:
            points.append(LatLon(lat=lat, lon=lon))
    return points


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
        ring = _coordinates(_first_child_text(polygon, "coordinates") or "")
        if len(ring) >= 3:
            polygons.append(MapPolygon(name=name, ring=ring))
    return polygons


def _line_strings(placemark: Any, name: str, folder: list[str]) -> list[MapPath]:
    """Every <LineString> in a placemark, as an editable path.

    Two points is a line; anything shorter is a stray coordinate rather than a
    route. A <Polygon>'s boundary is a LinearRing, not a LineString, so rings
    never arrive here by accident.
    """
    paths: list[MapPath] = []
    for line in placemark.iter():
        if _local(line.tag) != "LineString":
            continue
        points = _coordinates(_first_child_text(line, "coordinates") or "")
        if len(points) >= 2:
            paths.append(MapPath(name=name, points=points, source_folder=list(folder)))
    return paths


def _read_placemark(
    placemark: Any,
    *,
    folder: list[str],
    icons: dict[str, str],
    pins: list[Pin],
    polygons: list[MapPolygon],
    paths: list[MapPath],
    cameras: list[MapCamera],
) -> int:
    """Append this placemark's pin, camera, polygons and paths. Returns skipped."""
    raw_name = (_direct_child_text(placemark, "name") or "").strip()
    polygons.extend(_polygon_rings(placemark, raw_name))
    paths.extend(_line_strings(placemark, raw_name, folder))
    point = next((el for el in placemark.iter() if _local(el.tag) == "Point"), None)
    if point is None:
        return 0  # polygon/line placemarks are not pins

    coords_text = _first_child_text(point, "coordinates") or ""
    parts = coords_text.strip().split(",")
    try:
        lon, lat = float(parts[0]), float(parts[1])
    except (IndexError, ValueError):
        return 1
    if not (-180 <= lon <= 180 and -90 <= lat <= 90):
        return 1

    # A camera is not a study location, so it never reaches the pin path — it
    # would otherwise arrive as an unclassified pin waiting to be given a type.
    if _is_camera(placemark, _placemark_icon_href(placemark, icons)):
        cameras.append(
            MapCamera(
                name=raw_name or "Camera",
                lat=lat,
                lon=lon,
                source_folder=list(folder),
            )
        )
        return 0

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
    if pin is None:
        # Somebody else's file: keep what the client gave us and let an analyst
        # classify it in the app.
        pin = Pin(
            lat=lat,
            lon=lon,
            orig_name=name,
            type="SOURCE",
            source_name=name,
            source_color_key=_icon_color_key(_placemark_icon_href(placemark, icons)),
            source_folder=list(folder),
            description=(_direct_child_text(placemark, "description") or "").strip(),
        )
    pins.append(pin)
    return 0


def _collect(
    container: Any,
    *,
    folder: list[str],
    icons: dict[str, str],
    pins: list[Pin],
    polygons: list[MapPolygon],
    paths: list[MapPath],
    cameras: list[MapCamera],
) -> int:
    """Walk direct children in document order, carrying the folder path down."""
    skipped = 0
    collected = {"pins": pins, "polygons": polygons, "paths": paths, "cameras": cameras}
    for child in container:
        tag = _local(child.tag)
        if tag == "Placemark":
            skipped += _read_placemark(child, folder=folder, icons=icons, **collected)
        elif tag == "Folder":
            child_name = (_direct_child_text(child, "name") or "").strip()
            # An unnamed folder adds no level a reader could see, so its pins
            # are filed against whatever folder encloses it.
            nested = folder + [child_name] if child_name else folder
            skipped += _collect(child, folder=nested, icons=icons, **collected)
        elif tag == "Document":
            # A <Document> is the file, not a folder inside it — its name is the
            # file's own and would only add a level nobody drew.
            skipped += _collect(child, folder=folder, icons=icons, **collected)
    return skipped


ParsedFile = tuple[list[Pin], list[MapPolygon], list[MapPath], list[MapCamera], int]


def parse_kml_text(text: str) -> ParsedFile:
    """Parse Point placemarks (restoring app state), Polygons, paths and cameras."""
    try:
        root = fromstring(text)
    except XmlParseError as exc:
        raise ParseError(f"Not a valid KML document: {exc}") from exc

    pins: list[Pin] = []
    polygons: list[MapPolygon] = []
    paths: list[MapPath] = []
    cameras: list[MapCamera] = []
    skipped = _collect(
        root,
        folder=[],
        icons=_style_icons(root),
        pins=pins,
        polygons=polygons,
        paths=paths,
        cameras=cameras,
    )
    return pins, polygons, paths, cameras, skipped


def parse_kmz_bytes(data: bytes) -> ParsedFile:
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


def parse_upload(filename: str, data: bytes) -> ParsedFile:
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
