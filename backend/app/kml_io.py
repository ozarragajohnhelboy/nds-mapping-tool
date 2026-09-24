"""File parsing: KMZ / KML uploads and CSV/XLSX bulk-import rows.

- Every <Placemark> containing a <Point> becomes a pin; document order is
  preserved.
- Every <Polygon> outer boundary is carried through as an editable overlay so
  uploaded study areas remain visible on the map — teal when its border is the
  app's teal, the color of an area made under a DWY pin, and the usual yellow
  otherwise — and every <LineString> as an editable path, keeping the folder it
  sat in and coming back in whichever of the app's path colors it was drawn in.
- A point wearing Google Earth's stock movie-camera icon comes back as a camera
  rather than a pin, whether the app wrote it or somebody placed it in Google
  Earth Pro from the Icon picker. It keeps the folder it sat in, so a client
  who files their cameras under "CAM" gets that folder back on export.
- A point wearing any other icon out of the app's stock catalogue comes back as
  an icon marker, on the same terms and for the same reason: the shape is read
  from the href and the color from the IconStyle, so one placed in Google Earth
  Pro arrives here as the icon it is rather than as a pin waiting for a study
  type. Our own exports say so in ExtendedData and skip the guesswork.
- Names come from the placemark's <name>, defaulting to "Pin".
- App-generated files restore complete editor state from KML ExtendedData;
  older app exports are recovered from their stable ids, styles, and names.
- Anything else is a client's own file, and comes in as SOURCE pins: the
  placemark keeps its name, its pushpin color, its <description> and the folder
  it sat in, so an untouched import exports as the document it arrived as. An
  analyst assigns the study type (and with it the app's naming) per pin.
- A location list arrives in one of two layouts, and both come out of here as
  the same rows. (Street, City, State) is an address to geocode. The prepped
  (Location, Coordinates) layout already says where each place is, so its rows
  carry a lat/lon and need no geocoding at all, and its Location cell is the
  label of the place rather than an address. Either layout may name a "Custom
  ID" column — the client's own reference for the location. A header row is
  skipped when detected.
- A location list may also be the standard import template (DEV-359): a block
  of label/value rows — Region, Study Type, Date, Client Name, Firm Name, Email
  Subject, City-State — above the table of locations, blank rows or not in
  between. The block is read as the file's metadata and never as locations; the
  table is found by its column headings and read like any other list.
- A cell holding the literal "null" (or "undefined", "N/A" …) that an export
  script leaves in an empty one is read as the empty cell it stands for.
- A route list is the other kind of spreadsheet: (Main Road, Beginning, Ending,
  Custom ID, City, State), one route per row rather than one point per row. It
  comes out as beginning/ending pairs, each end named for the junction it is —
  "Creek Rd & NY 9G" — and both carrying the row's city, state and client id.
"""
from __future__ import annotations

import csv
import io
import json
import re
import zipfile
from datetime import date, timedelta
from typing import Any, Callable, NamedTuple, TypeVar

from defusedxml.ElementTree import ParseError as XmlParseError
from defusedxml.ElementTree import fromstring
from pydantic import ValidationError

from .constants import (
    ATR_PIN_STYLES,
    CAMERA_MARKER,
    DEFAULT_ATR_COLOR,
    DEFAULT_ICON_COLOR,
    DEFAULT_ICON_SHAPE,
    DEFAULT_PATH_COLOR,
    ICON_MARKER,
    ICON_SHAPE_PATHS,
    KML_ICON_COLORS,
    KML_PATH_COLORS,
    KML_POLY_COLORS,
    REGIONS,
    TEMPLATE_REGION_NAMES,
)
from .models import (
    CsvRow,
    IconColor,
    IconShape,
    ImportMetadata,
    LatLon,
    MapCamera,
    MapIcon,
    MapPath,
    MapPolygon,
    PathColor,
    Pin,
    PolygonColor,
    RoutePair,
)

# What makes the first row of a location list a header rather than a location.
# The prepped layout's own headings are matched whole, so a "Real Estate Row"
# in an unheaded file is no more likely to be mistaken for one than it already
# was.
_CSV_HEADER_RE = re.compile(
    r"street|city|state|\blocations?\b|\bcoordinates?\b|\bcustom[ _-]?id\b",
    re.IGNORECASE,
)
# A whole number a spreadsheet stored as a float — "821007.0" out of a cell that
# reads 821007. See _custom_id.
_WHOLE_FLOAT_RE = re.compile(r"(\d+)\.0+")
# A "39.624046, -105.027586" cell: latitude first, then a comma, a space, or
# both, which covers however the pair was pasted into the spreadsheet.
_COORD_PAIR_RE = re.compile(r"(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)")
# What a spreadsheet holds in a cell that holds nothing, once a script has
# written it out: the standard template's own "null", JavaScript's "undefined",
# Python's "None", pandas' "NaN" and Excel's "#N/A". Compared lower-cased. Read
# as the empty cell each one stands for, so a missing coordinate falls through
# to the geocoder and a missing id tags no pin with the word "null".
_EMPTY_CELLS = frozenset({"null", "undefined", "none", "nan", "n/a", "#n/a"})
# The label/value rows the standard import template opens with (DEV-359), by
# the label with its case, spacing and punctuation squashed out — the way a
# column heading is matched — naming the ImportMetadata field each one fills.
# The shorter forms are what somebody retyping the template tends to write.
_TEMPLATE_LABELS = {
    "region": "region",
    "studytype": "study_type",
    "date": "date",
    "dates": "date",
    "clientname": "client_name",
    "client": "client_name",
    "firmname": "firm_name",
    "firm": "firm_name",
    "emailsubject": "email_subject",
    "citystate": "city_state",
}
# The headings the template's table is found by: its own seven columns (Street,
# Coordinates, Beginning, End, City, State, Custom ID), the prepped layout's
# Location, the Address an address list is often headed with, and the other
# names a route list gives its road and its two ends. Whole cells only,
# squashed as above — the header block's "City-State" is a label, not a City
# column.
_TABLE_HEADINGS = frozenset(
    {
        "street",
        "address",
        "location",
        "locations",
        "coordinates",
        "coordinate",
        "mainroad",
        "road",
        "beginning",
        "begin",
        "start",
        "end",
        "ending",
        "finish",
        "city",
        "state",
        "customid",
        # The columns the CSV export writes that a location list may carry too
        # (DEV-366) — so the export's own sheet reads back as a list.
        "county",
        "mainstreet",
        "secondarystreet",
        "tertiarystreet",
    }
)
# An end of a route that already names both of its roads — "US Alt 27 & April
# Ct", which is how the standard template writes its Beginning and End — rather
# than the cross street alone. The "&" an analyst has always typed between two
# roads, or the "@" some write instead. See _junction.
_NAMES_A_JUNCTION_RE = re.compile(r"[&@]")
# The columns a list may name a location's streets in one by one (DEV-366), in
# the order the CSV export writes them: main, secondary, tertiary.
_STREET_COLUMNS = ("mainstreet", "secondarystreet", "tertiarystreet")
# Where Excel counts its dates from. A cell somebody typed "9/21/2026" into is
# stored in an .xlsx as the number of days since this — 46286 — and only the
# cell's number format, which is not read here, says it is a date at all.
_EXCEL_EPOCH = date(1899, 12, 30)
# The day counts a template's Date is believed to be one of: 1990-01-01 up to
# the end of 2099. A whole number in that window, in the one cell labelled a
# date, is a date the spreadsheet stored as a number. Anything else — "20260921",
# "092126" — is left as the text it is.
_EXCEL_DATE_SERIALS = range(32874, 73051)
_EXCEL_SERIAL_RE = re.compile(r"(\d+)(?:\.\d+)?")
_XLSX_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_XLSX_REL_NS = "{http://schemas.openxmlformats.org/package/2006/relationships}"
_APP_PIN_ID_RE = re.compile(r"^(tmc|atr|dwy|other)-pin-\d+$", re.IGNORECASE)
_GENERATED_NAME_RE = re.compile(r"^(.*)-(\d{3})(?:\s+(.*))?$")
_PERSONS_RE = re.compile(r"\s+\((\d+)\s+PERSON\)$", re.IGNORECASE)
_OTHER_STYLE_RE = re.compile(
    r"^#otherPin-(ylw|blue|grn|red|purple|pink|ltblu|wht)$",
    re.IGNORECASE,
)
# The way back from an ATR placemark's style to the color the pin wore, for an
# app export old enough to carry no metadata saying so ("atrpingreen" → "grn").
_ATR_COLOR_BY_STYLE = {style.lower(): color for color, style in ATR_PIN_STYLES.items()}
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
# Google Earth's stock icon set, keyed by the "<folder>/<file>.png" tail of an
# icon URL — the way back from what a file says a placemark draws with to which
# of the catalogue's shapes the app calls that. Matching the icon and not only
# our own ExtendedData is what lets an icon a client placed in Google Earth Pro
# come in as one here, the same promise their cameras already get.
_ICON_SHAPE_BY_PATH = {path.lower(): key for key, path in ICON_SHAPE_PATHS.items()}
# The app's path colors, looked up by the BGR half of a KML color — the way back
# from what a file says a line is drawn in to which color the app calls that.
# Exact, so a file we wrote re-imports as the colors it went out in.
_PATH_COLOR_BY_BGR = {value[2:8].lower(): key for key, value in KML_PATH_COLORS.items()}
# And the same way back for an icon's tint. A separate name from the line map
# above even though the two palettes are one, because what they are read off is
# not: this one comes from an <IconStyle>, that one from a <LineStyle>.
_ICON_COLOR_BY_BGR = {value[2:8].lower(): key for key, value in KML_ICON_COLORS.items()}
# And for an area's border: the way back from what a file says a polygon is
# outlined in to which of the app's area colors that is — teal, for an area
# made under a DWY pin. Anything else is the yellow every other area wears.
_POLYGON_COLOR_BY_BGR = {
    border[2:8].lower(): key for key, (border, _fill) in KML_POLY_COLORS.items()
}


class ParseError(ValueError):
    """Raised when an uploaded file cannot be parsed; message is user-facing."""


# What reading one spreadsheet turns into: a location list, or a route list's
# beginning/ending pairs.
_Read = TypeVar("_Read")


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


def _styles(root: Any) -> tuple[dict[str, str], dict[str, str], dict[str, str]]:
    """Icon href, icon color and line color of every <Style> id, keyed by id.

    Google Earth almost never points a placemark straight at a <Style>: it
    writes a <StyleMap> pairing a normal and a highlight style and references
    that. Following the 'normal' pair is what makes the client's colors legible,
    and all three maps get the same treatment — a line's color reaches a
    placemark by exactly the same route its icon does.
    """
    icons: dict[str, str] = {}
    icon_colors: dict[str, str] = {}
    line_colors: dict[str, str] = {}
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
            # An IconStyle's own <color>, taken as a direct child so the <Icon>
            # inside it can never lend one of its own.
            tint = (_direct_child_text(icon, "color") or "").strip() if icon is not None else ""
            if tint:
                icon_colors[style_id] = tint
            line = next((e for e in elem.iter() if _local(e.tag) == "LineStyle"), None)
            color = (_direct_child_text(line, "color") or "").strip() if line is not None else ""
            if color:
                line_colors[style_id] = color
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
        for values in (icons, icon_colors, line_colors):
            if target in values:
                values[map_id] = values[target]
    return icons, icon_colors, line_colors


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


def _placemark_icon_color(placemark: Any, icon_colors: dict[str, str]) -> str:
    """The tint this placemark's icon draws with — inline style or shared id.

    The href's twin, and deliberately its own lookup rather than a second return
    from it: a placemark can take its icon from a shared style and override only
    the color inline, and reading the two together would make that file say the
    icon was inline too.
    """
    inline = next(
        (e for e in placemark.iter() if _local(e.tag) == "IconStyle"), None
    )
    if inline is not None:
        color = (_direct_child_text(inline, "color") or "").strip()
        if color:
            return color
    style_url = (_direct_child_text(placemark, "styleUrl") or "").strip()
    return icon_colors.get(style_url.lstrip("#"), "")


def _icon_shape_key(href: str) -> str:
    """Which catalogue shape an icon URL names, or "" when it names none.

    Matched on the last two segments of the path ("shapes/man.png"), so the
    scheme and host are none of this function's business: the export writes
    http:// because that is what Google Earth writes, the app draws the https://
    form of the same file, and a client's own copy may have arrived by either.
    """
    parts = href.split("?")[0].split("#")[0].lower().rsplit("/", 2)
    if len(parts) < 2:
        return ""
    return _ICON_SHAPE_BY_PATH.get("/".join(parts[-2:]), "")


def _icon_color_from_kml(color: str) -> IconColor:
    """The palette key a KML icon color names, defaulting to no tint at all.

    Only the BGR half is read: KML colors are AABBGGRR, and an alpha a client
    has faded is a transparency rather than a different color. Anything the
    palette doesn't hold — a color mixed by hand in Google Earth — comes back as
    white, which is the one value that leaves the icon's artwork alone.
    """
    return _ICON_COLOR_BY_BGR.get(color.strip().lower()[2:8], "wht")


def _marked_icon(placemark: Any) -> tuple[IconShape, IconColor] | None:
    """The shape and color our own export wrote into this placemark, if it did.

    Read in preference to the icon href below, for the reason the pins have
    their own ExtendedData: it is what the app meant, where the href and the
    style are only how that was drawn.
    """
    for data in placemark.iter():
        if _local(data.tag) != "Data" or data.attrib.get("name") != ICON_MARKER:
            continue
        try:
            values = json.loads(_first_child_text(data, "value") or "")
        except json.JSONDecodeError:
            return DEFAULT_ICON_SHAPE, DEFAULT_ICON_COLOR
        if not isinstance(values, dict):
            return DEFAULT_ICON_SHAPE, DEFAULT_ICON_COLOR
        shape = values.get("shape")
        color = values.get("color")
        return (
            shape if shape in ICON_SHAPE_PATHS else DEFAULT_ICON_SHAPE,
            color if color in KML_ICON_COLORS else DEFAULT_ICON_COLOR,
        )
    return None


# What an ATR pin's study settings were called before DEV-355 replaced them with
# checkboxes: a free-text duration and a region-specific count type, composed
# into a tail the new fields cannot express ("48-HR VOLUME CLASS (2 MACHINES)").
_LEGACY_ATR_FIELDS = ("atrSubtypeSelect", "atrDurationCustom")


def _keep_legacy_atr_name(payload: dict, exported_name: str) -> None:
    """Hold an old export's ATR name in place, since its settings are gone.

    A file exported before DEV-355 carries settings this app no longer has a
    field for, so re-reading it would silently rename "ATR-001 48-HR VOLUME
    CLASS" down to a bare "ATR-001". The name is what the client has in hand, so
    it is kept the way any other name somebody chose is kept — as a name
    override, which the analyst can clear to move the pin onto the new
    checkboxes. Nothing to do for a pin that already carries one.
    """
    if payload.get("type") != "ATR" or str(payload.get("nameOverride") or "").strip():
        return
    if not any(str(payload.get(field) or "").strip() for field in _LEGACY_ATR_FIELDS):
        return
    if exported_name.strip():
        payload["nameOverride"] = exported_name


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
            _keep_legacy_atr_name(payload, fallback_name)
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
        values["atr_color_key"] = _ATR_COLOR_BY_STYLE.get(
            style_url.lstrip("#").lower(), DEFAULT_ATR_COLOR
        )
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
            # An export this old was named under the duration/count-type rule
            # DEV-355 retired, and its tail cannot be expressed as study
            # checkboxes. Keep the name the client already has by holding it as
            # an override, the same way _keep_legacy_atr_name does for the
            # metadata path; clearing it moves the pin onto the new checkboxes.
            # A bare "ATR-001" needs none of that — it is already what the new
            # rule would build.
            if tail:
                values["name_override"] = name
        elif pin_type == "OTHER":
            values["other_suffix"] = automatic_number
        # A DWY pin has no settings to read back out of its name (DEV-358):
        # "DWY-001" is all of it.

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


def _polygon_rings(placemark: Any, name: str, color: PolygonColor = "") -> list[MapPolygon]:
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
            polygons.append(MapPolygon(name=name, ring=ring, color=color))
    return polygons


def _polygon_color(kml_color: str) -> PolygonColor:
    """Which of the app's area colors a KML border color is.

    Only the BGR half is compared, as for a path, so a border Google Earth
    rewrote at another opacity still reads as the color it looks. The app's teal
    comes back teal — an area made under a DWY pin, exported and uploaded again,
    is still the driveway's color — and everything else is the yellow every
    other area is drawn in, which is what an uploaded area has always been.
    """
    value = kml_color.strip().lstrip("#").lower()
    if len(value) < 8:
        return ""
    return _POLYGON_COLOR_BY_BGR.get(value[2:8], "")


def _placemark_line_color(placemark: Any, line_colors: dict[str, str]) -> str:
    """The KML color this placemark's lines draw in — inline style or shared id."""
    inline = next((e for e in placemark.iter() if _local(e.tag) == "LineStyle"), None)
    if inline is not None:
        color = (_direct_child_text(inline, "color") or "").strip()
        if color:
            return color
    style_url = (_direct_child_text(placemark, "styleUrl") or "").strip()
    return line_colors.get(style_url.lstrip("#"), "")


def _path_color(kml_color: str) -> PathColor:
    """Which of the app's path colors a KML line color is.

    Alpha is ignored and only the BGR half compared, so a line Google Earth
    wrote at a different opacity still reads as the color it looks. Anything the
    palette has no name for — a client's own off-teal kerb line — comes in green,
    the color every imported path had before there was a choice.
    """
    value = kml_color.strip().lstrip("#").lower()
    if len(value) < 8:
        return DEFAULT_PATH_COLOR
    return _PATH_COLOR_BY_BGR.get(value[2:8], DEFAULT_PATH_COLOR)


def _line_strings(
    placemark: Any, name: str, folder: list[str], color: PathColor
) -> list[MapPath]:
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
            paths.append(
                MapPath(name=name, points=points, color=color, source_folder=list(folder))
            )
    return paths


def _is_visible(elem: Any) -> bool:
    """What a placemark's or folder's <visibility> says — ticked unless the
    element is there and says 0, which is the one way KML has of saying
    unticked. Google Earth writes it for every row somebody has switched off,
    and reads it back the same way."""
    return (_direct_child_text(elem, "visibility") or "1").strip() != "0"


def _read_placemark(
    placemark: Any,
    *,
    folder: list[str],
    visible: bool,
    icon_hrefs: dict[str, str],
    icon_colors: dict[str, str],
    line_colors: dict[str, str],
    pins: list[Pin],
    polygons: list[MapPolygon],
    paths: list[MapPath],
    cameras: list[MapCamera],
    icons: list[MapIcon],
) -> int:
    """Append this placemark's pin, camera, icon, polygons and paths.

    `visible` is whether the folders over it are ticked; a placemark in an
    unticked folder is not showing whatever its own element says, which is how
    Google Earth reads it too. Returns how many placemarks it had to skip.
    """
    raw_name = (_direct_child_text(placemark, "name") or "").strip()
    shown = visible and _is_visible(placemark)
    before = len(polygons), len(paths)
    # An area's border and a line are both a LineStyle, reached the same way.
    line_color = _placemark_line_color(placemark, line_colors)
    polygons.extend(_polygon_rings(placemark, raw_name, _polygon_color(line_color)))
    paths.extend(_line_strings(placemark, raw_name, folder, _path_color(line_color)))
    if not shown:
        for polygon in polygons[before[0]:]:
            polygon.visible = False
        for path in paths[before[1]:]:
            path.visible = False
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

    href = _placemark_icon_href(placemark, icon_hrefs)

    # A camera is not a study location, so it never reaches the pin path — it
    # would otherwise arrive as an unclassified pin waiting to be given a type.
    # Read before the icons below, because the movie-camera shape is one of
    # Google Earth's own and a camera is the more specific thing to be.
    if _is_camera(placemark, href):
        cameras.append(
            MapCamera(
                name=raw_name or "Camera",
                lat=lat,
                lon=lon,
                source_folder=list(folder),
                visible=shown,
            )
        )
        return 0

    # Nor is an icon. What the app wrote is read first, and a file that never
    # came from here is judged by the icon it draws with — a client who picked
    # a car out of Google Earth's own Icon picker has already said what that
    # point is, and reading it back as a pushpin would throw that away.
    marked = _marked_icon(placemark)
    shape = marked[0] if marked else _icon_shape_key(href)
    if shape:
        icons.append(
            MapIcon(
                name=raw_name or "Icon",
                lat=lat,
                lon=lon,
                shape=shape,
                color=(
                    marked[1]
                    if marked
                    else _icon_color_from_kml(_placemark_icon_color(placemark, icon_colors))
                ),
                source_folder=list(folder),
                visible=shown,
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
            source_color_key=_icon_color_key(href),
            source_folder=list(folder),
            description=(_direct_child_text(placemark, "description") or "").strip(),
        )
    # The checkbox is the file's to say, whichever road the pin came in by:
    # our own metadata never carries it, and a client's file has only this.
    pin.visible = shown
    pins.append(pin)
    return 0


def _collect(
    container: Any,
    *,
    folder: list[str],
    visible: bool = True,
    icon_hrefs: dict[str, str],
    icon_colors: dict[str, str],
    line_colors: dict[str, str],
    pins: list[Pin],
    polygons: list[MapPolygon],
    paths: list[MapPath],
    cameras: list[MapCamera],
    icons: list[MapIcon],
) -> int:
    """Walk direct children in document order, carrying the folder path down —
    and whether the folders so far are ticked, since an unticked folder hides
    everything under it the way it does in Google Earth."""
    skipped = 0
    styles = {
        "icon_hrefs": icon_hrefs,
        "icon_colors": icon_colors,
        "line_colors": line_colors,
    }
    collected = {
        "pins": pins,
        "polygons": polygons,
        "paths": paths,
        "cameras": cameras,
        "icons": icons,
    }
    for child in container:
        tag = _local(child.tag)
        if tag == "Placemark":
            skipped += _read_placemark(
                child, folder=folder, visible=visible, **styles, **collected
            )
        elif tag == "Folder":
            child_name = (_direct_child_text(child, "name") or "").strip()
            # An unnamed folder adds no level a reader could see, so its pins
            # are filed against whatever folder encloses it.
            nested = folder + [child_name] if child_name else folder
            skipped += _collect(
                child,
                folder=nested,
                visible=visible and _is_visible(child),
                **styles,
                **collected,
            )
        elif tag == "Document":
            # A <Document> is the file, not a folder inside it — its name is the
            # file's own and would only add a level nobody drew.
            skipped += _collect(
                child,
                folder=folder,
                visible=visible and _is_visible(child),
                **styles,
                **collected,
            )
    return skipped


class ParsedFile(NamedTuple):
    """Everything one uploaded KMZ/KML turned out to hold.

    A NamedTuple rather than a plain tuple so the next kind of thing the map
    learns to carry can be added without every caller having to count commas —
    the ones already written go on unpacking it positionally.
    """

    pins: list[Pin]
    polygons: list[MapPolygon]
    paths: list[MapPath]
    cameras: list[MapCamera]
    icons: list[MapIcon]
    skipped: int


def parse_kml_text(text: str) -> ParsedFile:
    """Parse Point placemarks (restoring app state), Polygons, paths, cameras
    and icons."""
    try:
        root = fromstring(text)
    except XmlParseError as exc:
        raise ParseError(f"Not a valid KML document: {exc}") from exc

    pins: list[Pin] = []
    polygons: list[MapPolygon] = []
    paths: list[MapPath] = []
    cameras: list[MapCamera] = []
    icons: list[MapIcon] = []
    icon_hrefs, icon_colors, line_colors = _styles(root)
    skipped = _collect(
        root,
        folder=[],
        icon_hrefs=icon_hrefs,
        icon_colors=icon_colors,
        line_colors=line_colors,
        pins=pins,
        polygons=polygons,
        paths=paths,
        cameras=cameras,
        icons=icons,
    )
    return ParsedFile(pins, polygons, paths, cameras, icons, skipped)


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


def _header_index(header: list[str], name: str) -> int | None:
    for index, value in enumerate(header):
        if value.strip().lower() == name:
            return index
    return None


def _filled(value: str) -> str:
    """A cell's text, or "" when all it says is that it is empty ("null" …)."""
    value = value.strip()
    return "" if value.lower() in _EMPTY_CELLS else value


def _cell(raw: list[str], index: int | None) -> str:
    return _filled(raw[index]) if index is not None and index < len(raw) else ""


def _squashed(value: str) -> str:
    """A heading or label with its case, spacing and punctuation squashed out."""
    return "".join(ch for ch in value.lower() if ch.isalnum())


def _named_index(header: list[str], *names: str) -> int | None:
    """Which column carries one of these headings, however it was spelled.

    Matched with the punctuation and spacing squashed out, so "Custom ID",
    "CustomID" and "custom_id" are all the one column. Unlike Street/City/State
    none of these headings has a positional fallback: a file that doesn't name
    the column hasn't got it, and reading the fourth column of one that hasn't
    would invent an id — or a coordinate — out of whatever the client happened
    to keep there.
    """
    wanted = set(names)
    for index, value in enumerate(header):
        if _squashed(value) in wanted:
            return index
    return None


def _coordinate_pair(value: str) -> tuple[float, float] | None:
    """The (lat, lon) a "39.624046, -105.027586" cell holds, or None.

    Latitude first — the order a prepped file is written in and the order Google
    Maps shows a place in, which is the reverse of KML's own lon,lat. That is
    why this exists alongside _coordinates() rather than calling it.

    Anything that isn't a readable pair of degrees comes back None, and the row
    falls through to being geocoded from its address like any other.
    """
    match = _COORD_PAIR_RE.fullmatch(value.strip())
    if not match:
        return None
    lat, lon = float(match.group(1)), float(match.group(2))
    if -90 <= lat <= 90 and -180 <= lon <= 180:
        return lat, lon
    return None


def _custom_id(raw: list[str], index: int | None) -> str:
    """The row's id as the text it was typed as, never as the number it looks like.

    An id is a label the client files a location under, so it is carried through
    verbatim — leading zeros and all. The one thing that is corrected is a whole
    number a spreadsheet handed over as a float: "821007.0" is Excel's storage,
    not anybody's reference for a junction.
    """
    value = _cell(raw, index)
    match = _WHOLE_FLOAT_RE.fullmatch(value)
    return match.group(1) if match else value


def _streets(text: str) -> tuple[str, str, str]:
    """The main, secondary and tertiary street a Street cell names (DEV-366).

    "Main St & Oak Ave" is a junction of two, split on the "&" an analyst types
    between roads or the "@" some write instead — the same marks _junction
    reads. A road with a slash in it ("SR 16/US 29") is one road with two names,
    so a slash splits nothing. A fourth road and beyond stay on the third,
    joined the way they were written, rather than being dropped.
    """
    parts = [part.strip() for part in _NAMES_A_JUNCTION_RE.split(text)]
    parts = [part for part in parts if part]
    if len(parts) > 3:
        parts = [*parts[:2], " & ".join(parts[2:])]
    main, secondary, tertiary = [*parts, "", "", ""][:3]
    return main, secondary, tertiary


def _location_rows(raw_rows: list[list[str]], headed: bool = False) -> list[CsvRow]:
    """Location rows out of either layout; skips blank lines and a header row.

    (Street, City, State) is the long-standing one, and its three columns are
    read positionally when the file names none of them — which is every file
    written before the headings mattered, and "Address,City,State" today.

    Naming a Location or a Coordinates column says the file is the prepped
    layout instead, and nothing in that one is positional: its second column is
    a coordinate pair, not a city, so guessing at it is worse than leaving it
    blank. Location stands where the street address stands in the other layout —
    it is what the row is called, and what it would be geocoded from if its
    coordinates turned out to be unreadable.

    A "Custom ID" column comes along in either — the client's own reference for
    the location, which the import names its pins by. So do a County column and
    Main, Secondary and Tertiary Street columns (DEV-366), which are what the
    CSV export writes: a list carrying its streets one to a column is read as
    though its Street cell had named them all, and one with a Street cell has
    its streets split out of that. A Location is a place's name, not a street,
    and names none.

    `headed` says the first row is known to be the headings — the standard
    template's table, found by them — rather than left to the guess above.
    """
    street_index: int | None = 0
    city_index: int | None = 1
    state_index: int | None = 2
    custom_id_index: int | None = None
    coordinates_index: int | None = None
    county_index: int | None = None
    street_indexes: tuple[int | None, ...] = ()
    # Whether the Street a row is read with is really its Location.
    street_is_location = False

    if raw_rows and (headed or _CSV_HEADER_RE.search(" ".join(raw_rows[0]))):
        header = [cell.strip().lower() for cell in raw_rows[0]]
        street_index = _header_index(header, "street")
        city_index = _header_index(header, "city")
        state_index = _header_index(header, "state")
        custom_id_index = _named_index(header, "customid")
        coordinates_index = _named_index(header, "coordinates", "coordinate")
        location_index = _named_index(header, "location", "locations")
        county_index = _named_index(header, "county")
        street_indexes = tuple(_named_index(header, name) for name in _STREET_COLUMNS)
        streets_named = any(index is not None for index in street_indexes)
        if coordinates_index is None and location_index is None:
            # A list naming its streets column by column has them there, not
            # in whatever its first column happens to be.
            if street_index is None and not streets_named:
                street_index = 0
            city_index = 1 if city_index is None else city_index
            state_index = 2 if state_index is None else state_index
        elif street_index is None:
            street_index = location_index
            street_is_location = location_index is not None
        raw_rows = raw_rows[1:]

    rows: list[CsvRow] = []
    for raw in raw_rows:
        named = tuple(_cell(raw, index) for index in street_indexes)
        street = _cell(raw, street_index)
        if any(named):
            streets = (*named, "", "", "")[:3]
            # What the row is called, and geocoded from, when it has no Street
            # cell of its own: the junction its columns name.
            street = street or " & ".join(part for part in named if part)
        elif street_is_location:
            streets = ("", "", "")
        else:
            streets = _streets(street)
        city = _cell(raw, city_index)
        state = _cell(raw, state_index)
        at = _coordinate_pair(_cell(raw, coordinates_index))
        # A row that says where it is is a row, even with every other cell
        # empty: the coordinate is the location, and the label is the trimming.
        if not (street or city or state or at):
            continue
        address = ", ".join(part for part in (street, city, state) if part)
        rows.append(
            CsvRow(
                street=street,
                city=city,
                state=state,
                address=address,
                custom_id=_custom_id(raw, custom_id_index),
                lat=at[0] if at else None,
                lon=at[1] if at else None,
                county=_cell(raw, county_index),
                main_street=streets[0],
                secondary_street=streets[1],
                tertiary_street=streets[2],
            )
        )
    return rows


# ── The standard import template (DEV-359) ──────────────────────────────────


def _template_entry(row: list[str]) -> tuple[str, str] | None:
    """The (field, value) a row of the template's header block holds, or None.

    A label and its value and nothing else: the label is the row's first filled
    cell and the value the next one along, so "Region | Florida" reads the same
    however far across it was typed. Anything more than that is not one — a
    plain list headed "Region, Street, City, State" or "Region, Location" opens
    with a label's word too, and is still a list with a header row, read as it
    always was. A value that only says it is empty ("null") is blank, as it is
    in the table.
    """
    cells = [cell.strip() for cell in row if cell.strip()]
    if not cells or len(cells) > 2:
        return None
    field = _TEMPLATE_LABELS.get(_squashed(cells[0]))
    value = cells[1] if len(cells) > 1 else ""
    if field is None or _squashed(value) in _TABLE_HEADINGS:
        return None
    return field, _filled(value)


def _is_table_header(row: list[str]) -> bool:
    """Whether a row is the headings of the template's location table.

    Two standard headings as whole cells at least — the template's table has
    seven — so a stray row between the header block and the table that happens
    to say "City" somewhere is not taken for it.
    """
    return sum(_squashed(cell) in _TABLE_HEADINGS for cell in row) >= 2


def _split_template(
    raw_rows: list[list[str]],
) -> tuple[ImportMetadata | None, list[list[str]]]:
    """The standard template's header block, and the location table under it.

    The table begins at its first row of headings, and everything above that
    is the block: its labelled rows are the file's metadata, and anything else
    in it — a label this app does not know, a note — is neither metadata nor a
    location. The blank rows that usually separate the two are gone before
    this sees them (see _csv_raw_rows), so however many there were makes no
    difference. Over a list with no headings, the block is the run of labelled
    rows the file opens with.

    A file with no labelled row above its table is not the template, and comes
    back exactly as it arrived with no metadata — so every location list that
    imported before this imports the same way now.
    """
    header_at = next(
        (index for index, row in enumerate(raw_rows) if _is_table_header(row)), None
    )
    if header_at is None:
        header_at = next(
            (index for index, row in enumerate(raw_rows) if _template_entry(row) is None),
            len(raw_rows),
        )
    entries = [entry for entry in map(_template_entry, raw_rows[:header_at]) if entry]
    if not entries:
        return None, raw_rows
    values: dict[str, str] = {}
    for field, value in entries:
        # A label given twice keeps the first value it was given.
        if value and field not in values:
            values[field] = value
    return _import_metadata(values), raw_rows[header_at:]


def _template_date(value: str) -> str:
    """The template's Date as the text it reads, even where Excel kept a number.

    A date typed into an .xlsx is stored as a day count — 46286 for 9/21/2026 —
    and only the cell's number format, which is not read here, makes Excel show
    it as a date. A count inside the window comes back written the way the
    template writes its own example, mm.dd.yyyy; any other value is left as the
    file gave it.
    """
    match = _EXCEL_SERIAL_RE.fullmatch(value)
    if match and int(match.group(1)) in _EXCEL_DATE_SERIALS:
        return (_EXCEL_EPOCH + timedelta(days=int(match.group(1)))).strftime("%m.%d.%Y")
    return value


def _region_squashed(value: str) -> str:
    """A region's name squashed for matching, with "&" read as "and"."""
    return _squashed(value.replace("&", " and ").replace("+", " and "))


# Every name a template's Region row may give a region by — the region's own
# label, and the client's names for it in constants.TEMPLATE_REGION_NAMES —
# squashed, to that region's key.
_REGION_BY_NAME = {
    **{_region_squashed(region["label"]): region["key"] for region in REGIONS},
    **{_region_squashed(name): key for name, key in TEMPLATE_REGION_NAMES.items()},
}


def _region_key(value: str) -> str:
    """Which of the app's regions a template's Region names, or "" for none.

    The client's field mapping decides it: "Florida" and "Southeast" are FL &
    SE, "Mid-Atlantic" is NE & Mid Atlantic, and so on. A name it gives no
    region — Midwest, NYC, NYS, Nationwide — or does not list at all is none,
    left for the analyst to choose rather than guessed at.
    """
    return _REGION_BY_NAME.get(_region_squashed(value), "")


def _import_metadata(values: dict[str, str]) -> ImportMetadata:
    """The header block's values, and the region its Region names."""
    region = values.get("region", "")
    return ImportMetadata(
        region=region,
        region_key=_region_key(region),
        study_type=values.get("study_type", ""),
        date=_template_date(values.get("date", "")),
        client_name=values.get("client_name", ""),
        firm_name=values.get("firm_name", ""),
        email_subject=values.get("email_subject", ""),
        city_state=values.get("city_state", ""),
    )


class LocationFile(NamedTuple):
    """What one uploaded location list turned out to hold: its rows, and the
    standard template's header block when it had one (None when it had not)."""

    rows: list[CsvRow]
    metadata: ImportMetadata | None


def _location_file(raw_rows: list[list[str]]) -> LocationFile:
    """A location list, read past the template's header block when it has one."""
    metadata, table = _split_template(raw_rows)
    headed = metadata is not None and bool(table) and _is_table_header(table[0])
    return LocationFile(_location_rows(table, headed=headed), metadata)


def _junction(main_road: str, cross_street: str) -> str:
    """What to call the point where a run's main road meets a cross street.

    "Creek Rd & East Dorsey Ln" — the same "A & B" an analyst has always typed
    into the Street column by hand, and what the geocoder wants for a junction.
    A row that names only one of the two is left saying only that: half a
    junction is still a place, and inventing the other half is not this
    function's business.

    An end that names its junction already — "US Alt 27 & April Ct", the way
    the standard import template writes a Beginning and an End — is that
    junction as it stands. Put on the main road again it would be a place that
    is not there: "US Alt 27 & Bridge St & US Alt 27 & April Ct".
    """
    if not (main_road and cross_street):
        return main_road or cross_street
    if _NAMES_A_JUNCTION_RE.search(cross_street):
        return cross_street
    return f"{main_road} & {cross_street}"


def _route_end(main_road: str, cross_street: str, city: str, state: str, custom_id: str) -> CsvRow:
    """One end of a route, in the shape every location downstream is read in —
    its streets included, which for "Creek Rd & East Dorsey Ln" are the main
    road and the cross street the run begins or ends at."""
    street = _junction(main_road, cross_street)
    main_street, secondary_street, tertiary_street = _streets(street)
    return CsvRow(
        street=street,
        city=city,
        state=state,
        address=", ".join(part for part in (street, city, state) if part),
        custom_id=custom_id,
        main_street=main_street,
        secondary_street=secondary_street,
        tertiary_street=tertiary_street,
    )


def _route_pairs(raw_rows: list[list[str]]) -> list[RoutePair]:
    """Beginning/ending pairs out of a route list — one route per row.

    The layout is (Main Road, Beginning, Ending, Custom ID, City, State): a row
    per job, naming the road the count runs along and the two cross streets it
    runs between. Both ends are therefore junctions *on the same road*, in the
    same city, filed under the same client id — which is the whole reason the
    two lists became one file. An id read here is the row's own, so it cannot
    disagree with itself the way two separate files could.

    Unlike a location list this one is headed or it is nothing: the columns are
    six, none of them is where a location list would put it, and reading them
    positionally out of an unheaded file would quietly build routes between
    places nobody named. A file that doesn't say which column is which is
    turned away instead.

    Rows missing either end are skipped — a route needs two of them — as are
    blank lines, which is what the trailing empty rows of an exported sheet are.
    So the standard import template's table (Street, Coordinates, Beginning,
    End, City, State, Custom ID) reads as a route list too, once the header
    block above it is off (see _route_file): its rows with a Beginning and an
    End are the routes, and its rows without — the TMC locations — are not.
    """
    header = [cell.strip().lower() for cell in raw_rows[0]] if raw_rows else []
    beginning_index = _named_index(header, "beginning", "begin", "start")
    ending_index = _named_index(header, "ending", "end", "finish")
    if beginning_index is None or ending_index is None:
        raise ParseError(
            "A route list needs Beginning and Ending columns. Expected headings: "
            "Main Road, Beginning, Ending, Custom ID, City, State."
        )
    main_road_index = _named_index(header, "mainroad", "road", "street")
    city_index = _named_index(header, "city")
    state_index = _named_index(header, "state")
    custom_id_index = _named_index(header, "customid")

    pairs: list[RoutePair] = []
    for raw in raw_rows[1:]:
        beginning = _cell(raw, beginning_index)
        ending = _cell(raw, ending_index)
        if not (beginning and ending):
            continue
        main_road = _cell(raw, main_road_index)
        city = _cell(raw, city_index)
        state = _cell(raw, state_index)
        custom_id = _custom_id(raw, custom_id_index)
        pairs.append(
            RoutePair(
                beginning=_route_end(main_road, beginning, city, state, custom_id),
                ending=_route_end(main_road, ending, city, state, custom_id),
            )
        )
    return pairs


class RouteFile(NamedTuple):
    """What one uploaded route list turned out to hold: its routes, and the
    standard template's header block when it had one (None when it had not)."""

    pairs: list[RoutePair]
    metadata: ImportMetadata | None


def _route_file(raw_rows: list[list[str]]) -> RouteFile:
    """A route list, read past the template's header block when it has one."""
    metadata, table = _split_template(raw_rows)
    return RouteFile(_route_pairs(table), metadata)


def _csv_raw_rows(data: bytes) -> list[list[str]]:
    """A CSV's cells, blank lines dropped, before any layout is read into them.

    Shared by the two things a spreadsheet can be here — a list of locations and
    a list of routes — because which one it is, is a question about the headings
    on row 1, not about how the file is spelled on disk.
    """
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("latin-1")

    return [
        row for row in csv.reader(io.StringIO(text))
        if any(cell.strip() for cell in row)
    ]


def parse_csv_bytes(data: bytes) -> list[CsvRow]:
    """Parse a CSV location list into geocodable rows."""
    return _location_file(_csv_raw_rows(data)).rows


def _xlsx_text(elem: Any) -> str:
    return "".join((node.text or "") for node in elem.iter() if _local(node.tag) == "t")


def _xlsx_shared_strings(archive: zipfile.ZipFile) -> list[str]:
    try:
        data = archive.read("xl/sharedStrings.xml")
    except KeyError:
        return []
    root = fromstring(data)
    return [_xlsx_text(item) for item in root.iter() if item.tag == f"{_XLSX_NS}si"]


def _xlsx_first_sheet_path(archive: zipfile.ZipFile) -> str:
    try:
        workbook = fromstring(archive.read("xl/workbook.xml"))
        rels = fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    except (KeyError, XmlParseError) as exc:
        raise ParseError("Not a readable XLSX workbook.") from exc

    first_sheet = next((item for item in workbook.iter() if _local(item.tag) == "sheet"), None)
    if first_sheet is None:
        raise ParseError("The XLSX workbook has no sheets.")
    rel_id = first_sheet.attrib.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
    if not rel_id:
        raise ParseError("The XLSX workbook's first sheet is missing its relationship id.")

    targets = {
        rel.attrib.get("Id"): rel.attrib.get("Target", "")
        for rel in rels.iter()
        if rel.tag == f"{_XLSX_REL_NS}Relationship"
    }
    target = targets.get(rel_id, "").replace("\\", "/")
    if not target:
        raise ParseError("The XLSX workbook's first sheet could not be found.")
    if target.startswith("/"):
        return target.lstrip("/")
    if target.startswith("xl/"):
        return target
    return f"xl/{target}"


def _xlsx_col_index(ref: str) -> int:
    letters = "".join(ch for ch in ref if ch.isalpha()).upper()
    total = 0
    for ch in letters:
        total = total * 26 + (ord(ch) - ord("A") + 1)
    return max(total - 1, 0)


def _xlsx_cell_value(cell: Any, shared: list[str]) -> str:
    kind = cell.attrib.get("t", "")
    if kind == "inlineStr":
        return _xlsx_text(cell).strip()

    raw = next((child.text for child in cell if _local(child.tag) == "v"), None)
    if raw is None:
        return ""
    if kind == "s":
        try:
            return shared[int(raw)].strip()
        except (ValueError, IndexError):
            return ""
    return raw.strip()


def _xlsx_raw_rows(data: bytes) -> list[list[str]]:
    """The first sheet's cells, blank rows dropped. See _csv_raw_rows."""
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise ParseError("Not a valid XLSX workbook.") from exc

    with archive:
        shared = _xlsx_shared_strings(archive)
        sheet_path = _xlsx_first_sheet_path(archive)
        try:
            sheet = fromstring(archive.read(sheet_path))
        except (KeyError, XmlParseError) as exc:
            raise ParseError("The XLSX workbook's first sheet could not be read.") from exc

    raw_rows: list[list[str]] = []
    for row in (item for item in sheet.iter() if _local(item.tag) == "row"):
        values: list[str] = []
        for cell in (item for item in row if _local(item.tag) == "c"):
            index = _xlsx_col_index(cell.attrib.get("r", "A1"))
            while len(values) <= index:
                values.append("")
            values[index] = _xlsx_cell_value(cell, shared)
        if any(value.strip() for value in values):
            raw_rows.append(values)
    return raw_rows


def parse_xlsx_bytes(data: bytes) -> list[CsvRow]:
    """Parse the first sheet of an XLSX location list into geocodable rows."""
    return _location_file(_xlsx_raw_rows(data)).rows


def parse_location_file(filename: str, data: bytes) -> LocationFile:
    """Parse a CSV or XLSX location list into rows, in either layout, and the
    standard template's header block when the file opens with one."""
    return _by_extension(filename, data, _location_file, "location")


def parse_route_file(filename: str, data: bytes) -> RouteFile:
    """Parse a CSV or XLSX route list into beginning/ending row pairs, and the
    standard template's header block when the file opens with one."""
    return _by_extension(filename, data, _route_file, "route")


def _by_extension(
    filename: str,
    data: bytes,
    read: Callable[[list[list[str]]], _Read],
    kind: str,
) -> _Read:
    """Read a spreadsheet with `read`, picking the reader off the extension."""
    lower = filename.lower()
    if lower.endswith(".csv"):
        return read(_csv_raw_rows(data))
    if lower.endswith(".xlsx"):
        return read(_xlsx_raw_rows(data))
    raise ParseError(f"Unsupported {kind} file type - please use .csv or .xlsx")
