"""The national pricing map: a read-only reference layer drawn under the user's work.

This is the one layer in the app nobody edits. It is company reference data —
which pricing tier a location falls in — that an analyst needs to *see* behind
their pins, and it never becomes part of their map: nothing here reaches the
pin list, the undo history, or the export. Drop a newer KMZ into
`national_pricing_map/` and the next request picks it up (the parse is cached on
the file's mtime and size), so a pricing change is a file swap, not a deploy.

Why we parse it here instead of pointing google.maps.KmlLayer at the file:
KmlLayer is rendered by Google's own servers, so the KMZ would have to sit on a
public URL — this app is internal-only — and the file is over KmlLayer's size
ceiling anyway. Converting to plain geometry means the browser draws it with the
same Polygon/Polyline/Marker objects the rest of the map already uses.

The conversion is lossy on purpose:
- <LookAt>/<Camera> viewpoints, altitudes and 15-decimal coordinate noise are
  dropped; 5 decimals is ~1 m, far past what a pricing radius needs.
- Styles collapse to what a browser overlay can draw: stroke, fill, width, icon.
Together those turn a 17 MB KML into a payload nginx gzips to a couple of MB.
"""
from __future__ import annotations

import itertools
import logging
import re
import zipfile
from pathlib import Path
from typing import Any, Iterator

from defusedxml.ElementTree import ParseError as XmlParseError
from defusedxml.ElementTree import fromstring

from .config import get_settings

logger = logging.getLogger(__name__)

# Where the KMZ lives. In Docker, compose bind-mounts the repo's
# national_pricing_map/ folder to /app/national_pricing_map read-only, so
# replacing the file needs no image rebuild. Running the backend straight from a
# checkout puts the repo root one level higher, hence the second candidate; the
# first existing one wins, and REFERENCE_LAYER_DIR overrides both.
_BACKEND_DIR = Path(__file__).resolve().parent.parent
_LAYER_DIR_CANDIDATES = (
    _BACKEND_DIR / "national_pricing_map",
    _BACKEND_DIR.parent / "national_pricing_map",
)


def layer_dir() -> Path:
    """The folder holding the pricing-map file."""
    override = (get_settings().reference_layer_dir or "").strip()
    if override:
        return Path(override)
    return next(
        (path for path in _LAYER_DIR_CANDIDATES if path.is_dir()),
        _LAYER_DIR_CANDIDATES[0],
    )

# Coordinate precision, in decimal places. 5 is ~1 metre at the equator — well
# past what a tier boundary drawn at national zoom can express, and it roughly
# halves the payload against the 15 decimals Google Earth writes.
_PRECISION = 5

# Anything larger is not a pricing map any more, and would take the browser down
# with it. Generous: the real file is ~17 MB uncompressed.
_MAX_UNCOMPRESSED_BYTES = 64 * 1024 * 1024

# KML paints a polygon's fill and its outline as two separate <Placemark>s, so a
# ring's own <LineString> twin arrives as a second feature. Both are kept —
# dropping either loses the look the analyst knows from Google Earth.


class ReferenceLayerError(RuntimeError):
    """Raised when the configured KMZ cannot be read; message is user-facing."""


def _local(tag: str) -> str:
    """Element tag without its XML namespace ('{ns}Point' -> 'Point')."""
    return tag.rsplit("}", 1)[-1]


def _direct_child(elem: Any, name: str) -> Any | None:
    for child in elem:
        if _local(child.tag) == name:
            return child
    return None


def _direct_child_text(elem: Any, name: str) -> str:
    child = _direct_child(elem, name)
    return (child.text or "").strip() if child is not None else ""


def _descendant(elem: Any, name: str) -> Any | None:
    for child in elem.iter():
        if _local(child.tag) == name:
            return child
    return None


def _kml_color(value: str) -> tuple[str, float] | None:
    """KML's aabbggrr hex -> ('#rrggbb', opacity).

    Note the byte order: KML writes alpha first and BGR after it, so a naive
    read of '4d00aaff' as RGBA would paint a pricing ring the wrong colour.
    """
    text = (value or "").strip().lstrip("#")
    if len(text) != 8:
        return None
    try:
        alpha = int(text[0:2], 16)
        blue = int(text[2:4], 16)
        green = int(text[4:6], 16)
        red = int(text[6:8], 16)
    except ValueError:
        return None
    return f"#{red:02x}{green:02x}{blue:02x}", round(alpha / 255, 3)


def _style_of(elem: Any) -> dict[str, Any]:
    """The drawable part of a <Style>: stroke, fill, icon, label visibility."""
    style: dict[str, Any] = {}

    line = _direct_child(elem, "LineStyle")
    if line is not None:
        color = _kml_color(_direct_child_text(line, "color"))
        if color:
            style["strokeColor"], style["strokeOpacity"] = color
        width = _direct_child_text(line, "width")
        if width:
            try:
                style["strokeWeight"] = round(float(width), 2)
            except ValueError:
                pass

    poly = _direct_child(elem, "PolyStyle")
    if poly is not None:
        color = _kml_color(_direct_child_text(poly, "color"))
        if color:
            style["fillColor"], style["fillOpacity"] = color
        # <fill>0</fill> means outline only — a tier ring drawn as a hoop.
        if _direct_child_text(poly, "fill") == "0":
            style["fillOpacity"] = 0
        if _direct_child_text(poly, "outline") == "0":
            style["strokeOpacity"] = 0

    icon_style = _direct_child(elem, "IconStyle")
    if icon_style is not None:
        icon = _descendant(icon_style, "Icon")
        href = _direct_child_text(icon, "href") if icon is not None else ""
        if href:
            # Google Earth writes http:// for its own icon host; the app is
            # served over https in production and would block the mixed content.
            style["icon"] = href.replace("http://", "https://", 1)
        scale = _direct_child_text(icon_style, "scale")
        if scale:
            try:
                style["iconScale"] = round(float(scale), 2)
            except ValueError:
                pass

    label_style = _direct_child(elem, "LabelStyle")
    if label_style is not None:
        # scale 0 is Google Earth's "placed, but don't draw the name" — the
        # difference between a clean tier map and one buried in duplicate text.
        if _direct_child_text(label_style, "scale") == "0":
            style["hideLabel"] = True

    return style


def _collect_styles(root: Any) -> dict[str, dict[str, Any]]:
    """Every style id resolved to its drawable properties.

    Google Earth rarely points a placemark straight at a <Style>: it writes a
    <StyleMap> pairing a normal and a highlight style and references that.
    Following the 'normal' half is what makes the tier colours come out right.
    """
    styles: dict[str, dict[str, Any]] = {}
    aliases: dict[str, str] = {}

    for elem in root.iter():
        style_id = elem.attrib.get("id", "")
        if not style_id:
            continue
        tag = _local(elem.tag)
        if tag == "Style":
            styles[style_id] = _style_of(elem)
        elif tag == "StyleMap":
            for pair in elem:
                if _local(pair.tag) != "Pair":
                    continue
                if _direct_child_text(pair, "key") == "normal":
                    target = _direct_child_text(pair, "styleUrl").lstrip("#")
                    if target:
                        aliases[style_id] = target

    for alias, target in aliases.items():
        # A map can point at another map. Walking the chain (and refusing to
        # revisit an id) keeps a self-referential file from spinning.
        seen = {alias}
        while target in aliases and target not in seen:
            seen.add(target)
            target = aliases[target]
        if target in styles:
            styles[alias] = styles[target]

    return styles


def _coords(text: str) -> list[list[float]]:
    """A KML <coordinates> blob -> [[lon, lat], …], altitude dropped.

    The layer is drawn flat on a 2D basemap, so the third component is noise —
    and in this file it is literally noise: values like -7.08e-10 for sea level.
    """
    points: list[list[float]] = []
    for token in (text or "").split():
        parts = token.split(",")
        if len(parts) < 2:
            continue
        try:
            lon = round(float(parts[0]), _PRECISION)
            lat = round(float(parts[1]), _PRECISION)
        except ValueError:
            continue
        # Google Earth repeats the previous vertex often enough at this
        # precision that dropping the duplicates measurably shrinks the payload
        # without changing the drawn shape.
        if points and points[-1][0] == lon and points[-1][1] == lat:
            continue
        points.append([lon, lat])
    return points


def _geometries(elem: Any) -> Iterator[dict[str, Any]]:
    """Drawable geometries under a placemark, <MultiGeometry> flattened out."""
    tag = _local(elem.tag)

    if tag == "Point":
        coords = _coords(_direct_child_text(elem, "coordinates"))
        if coords:
            yield {"kind": "point", "at": coords[0]}
    elif tag == "LineString":
        coords = _coords(_direct_child_text(elem, "coordinates"))
        if len(coords) >= 2:
            yield {"kind": "line", "path": coords}
    elif tag == "Polygon":
        outer = _descendant(_direct_child(elem, "outerBoundaryIs"), "coordinates")
        rings: list[list[list[float]]] = []
        if outer is not None:
            ring = _coords(outer.text or "")
            if len(ring) >= 3:
                rings.append(ring)
        if rings:
            # Inner boundaries become extra rings; Google Maps reads a Polygon's
            # second path onward as holes, which is exactly what KML means here.
            for boundary in elem:
                if _local(boundary.tag) != "innerBoundaryIs":
                    continue
                coords_elem = _descendant(boundary, "coordinates")
                if coords_elem is None:
                    continue
                hole = _coords(coords_elem.text or "")
                if len(hole) >= 3:
                    rings.append(hole)
            yield {"kind": "polygon", "rings": rings}
    elif tag in ("MultiGeometry", "Placemark"):
        for child in elem:
            yield from _geometries(child)


class _Ordinals:
    """Running numbers for the folders and placemarks met on the walk.

    They are what the Layers panel's tree is keyed on, because names alone do
    not tell the file's rows apart: the real map has two sibling folders both
    called "Northeast Private Tier Map", and the same tier name on a polygon
    and on the outline drawn round it. Numbered in document order, so they are
    stable for as long as the file is.
    """

    def __init__(self) -> None:
        self.folders = itertools.count()
        self.placemarks = itertools.count()


def _walk(
    container: Any,
    styles: dict[str, dict[str, Any]],
    folder: list[str],
    folder_ids: list[int],
    ordinals: _Ordinals,
) -> Iterator[dict[str, Any]]:
    """Depth-first walk yielding one feature per drawable geometry.

    Folders are carried down as a path so the frontend can group the layer the
    way Google Earth's sidebar does, without a second pass over the tree: the
    names, and beside them each folder's own number (`folderIds`, in step with
    `folder`). Every feature also carries its placemark's number, so the pieces
    of one <MultiGeometry> placemark stay one row there — one checkbox for the
    whole of a city drawn as five polygons. A nameless container is no row of
    its own and adds nothing to either path.
    """
    for child in container:
        tag = _local(child.tag)
        if tag in ("Document", "Folder"):
            name = _direct_child_text(child, "name")
            if name:
                yield from _walk(
                    child,
                    styles,
                    folder + [name],
                    folder_ids + [next(ordinals.folders)],
                    ordinals,
                )
            else:
                yield from _walk(child, styles, folder, folder_ids, ordinals)
        elif tag == "Placemark":
            placemark = next(ordinals.placemarks)
            style = dict(styles.get(_direct_child_text(child, "styleUrl").lstrip("#"), {}))
            # An inline <Style> on the placemark itself wins over the shared id.
            inline = _direct_child(child, "Style")
            if inline is not None:
                style.update(_style_of(inline))
            name = _direct_child_text(child, "name")
            for geometry in _geometries(child):
                feature: dict[str, Any] = {**geometry, "placemark": placemark}
                if name:
                    feature["name"] = name
                if folder:
                    feature["folder"] = folder
                    feature["folderIds"] = folder_ids
                if style:
                    feature["style"] = style
                yield feature


def _read_kml(path: Path) -> bytes:
    """The KML document inside a .kmz, or the file itself when it is a .kml."""
    if path.suffix.lower() == ".kml":
        return path.read_bytes()
    try:
        with zipfile.ZipFile(path) as archive:
            names = [n for n in archive.namelist() if n.lower().endswith(".kml")]
            if not names:
                raise ReferenceLayerError(f"{path.name} contains no .kml document.")
            # Google Earth writes doc.kml; prefer it when a KMZ carries several.
            name = next((n for n in names if n.lower().endswith("doc.kml")), names[0])
            info = archive.getinfo(name)
            if info.file_size > _MAX_UNCOMPRESSED_BYTES:
                raise ReferenceLayerError(
                    f"{path.name} unpacks to {info.file_size // (1024 * 1024)} MB, "
                    "which is too large to draw."
                )
            with archive.open(info) as handle:
                return handle.read()
    except zipfile.BadZipFile as exc:
        raise ReferenceLayerError(f"{path.name} is not a readable KMZ.") from exc


# Prefixes used somewhere in the document, and the ones the file declares.
# 'xml' is bound by the spec and must never be redeclared.
_PREFIX_USED_RE = re.compile(rb"<\s*([A-Za-z_][\w.-]*):|\s([A-Za-z_][\w.-]*):[\w.-]+\s*=")
_PREFIX_DECLARED_RE = re.compile(rb"xmlns:([A-Za-z_][\w.-]*)\s*=")
_ROOT_TAG_RE = re.compile(rb"<\s*(?:[A-Za-z_][\w.-]*:)?kml\b[^>]*", re.IGNORECASE)


def _bind_stray_prefixes(xml: bytes) -> bytes:
    """Declare namespace prefixes the file uses but never binds.

    Google Earth writes this file with a third-party <Document> pasted in whole,
    attributes and all — including an `xsi:schemaLocation` whose prefix only
    existed in the document it was copied from. A strict parser refuses the
    whole 17 MB over it. Binding the strays to placeholder URIs on the root
    costs nothing (the app reads local tag names, never namespace URIs) and is
    the difference between the layer drawing and the file being rejected.
    """
    used = {
        match.group(1) or match.group(2)
        for match in _PREFIX_USED_RE.finditer(xml)
    }
    missing = used - set(_PREFIX_DECLARED_RE.findall(xml)) - {b"xml", b"xmlns"}
    if not missing:
        return xml

    root = _ROOT_TAG_RE.search(xml)
    if root is None:
        return xml
    logger.info(
        "Binding undeclared XML prefixes: %s",
        ", ".join(sorted(p.decode("ascii", "replace") for p in missing)),
    )
    declarations = b"".join(
        b' xmlns:%s="urn:x-unbound:%s"' % (prefix, prefix) for prefix in sorted(missing)
    )
    return xml[: root.end()] + declarations + xml[root.end() :]


def source_file() -> Path | None:
    """The KMZ/KML to draw, or None when the folder is empty.

    Newest wins, so dropping in a replacement takes effect even if somebody
    leaves last quarter's file behind.
    """
    directory = layer_dir()
    if not directory.is_dir():
        return None
    candidates = [
        p
        for p in directory.iterdir()
        if p.is_file() and p.suffix.lower() in (".kmz", ".kml")
    ]
    if not candidates:
        return None
    return max(candidates, key=lambda p: p.stat().st_mtime)


def parse_layer(path: Path) -> dict[str, Any]:
    """Parse one KMZ/KML into the overlay payload the frontend draws."""
    try:
        root = fromstring(_bind_stray_prefixes(_read_kml(path)))
    except XmlParseError as exc:
        raise ReferenceLayerError(f"{path.name} is not valid KML: {exc}") from exc

    styles = _collect_styles(root)
    features = list(_walk(root, styles, [], [], _Ordinals()))
    document = _descendant(root, "Document")
    title = _direct_child_text(document, "name") if document is not None else ""

    return {
        "name": title or path.stem,
        "fileName": path.name,
        # The browser caches on this, so a swapped file invalidates it for free.
        "updatedAt": int(path.stat().st_mtime),
        "features": features,
    }


# Parsing 17 MB of XML takes a few seconds, so it happens once per file version
# and every later request is served from here. The key is the file's identity
# (path, mtime, size) rather than a flag, which is what lets a dropped-in
# replacement be picked up without restarting the container.
_cache: tuple[tuple[str, int, int], dict[str, Any]] | None = None


def get_layer() -> dict[str, Any] | None:
    """The parsed overlay, or None when no file is configured."""
    global _cache

    path = source_file()
    if path is None:
        return None

    stat = path.stat()
    key = (str(path), int(stat.st_mtime), stat.st_size)
    if _cache is not None and _cache[0] == key:
        return _cache[1]

    logger.info("Parsing reference layer %s (%d bytes)", path.name, stat.st_size)
    payload = parse_layer(path)
    logger.info("Reference layer %s: %d features", path.name, len(payload["features"]))
    _cache = (key, payload)
    return payload
