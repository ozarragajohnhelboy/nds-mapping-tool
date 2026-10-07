"""KML/KMZ generation for Google Earth and lossless app re-imports.

The file is the analyst's Places tree, written out. Every folder they made in
the panel and every uploaded file's row becomes a <Folder> named after it,
nested as the panel nests them (see ExportNode), and what is filed in each one
is arranged inside it by the rules below — the same rules the panel draws by
(frontend/src/arrangement.ts is their port, and tests/data/arrangement.json
holds one document both sides are checked against), so what an analyst sees in
Places is what a client opens in Google Earth. An item filed nowhere sits at
the top of the document.

The pairing below reaches across the whole document: an area drawn round a pin
is written under that pin wherever each of them was filed, so an area drawn
with nothing picked (which lands at the top of Temporary Places) still follows
the uploaded pin it encloses into the file's own folder. Only what pairs with
nothing stays in the folder it was filed in — and what the analyst filed by
hand (`placed`), which pairs only within its own folder: a camera dragged into
a file stays in the file, under the file's own pin of that number if there is
one, whatever pin elsewhere would otherwise have claimed it.

A TMC pin's study area — the yellow square the app draws round a pin when it
becomes TMC, the one the v3 macro used to add at export — is content: an
ordinary polygon in the document, linked to its pin by `pin_id`. A DWY pin
carries the same square in teal (DEV-358), linked the same way. It is
written directly after that pin inside the pin's folder, paired by the link
rather than by whether the pin still happens to fall inside it, since the
analyst may have resized it. The export never generates a square itself: a
TMC or DWY pin without one — its square deleted, or the pin uploaded from an
older export whose squares arrived as plain polygons — exports as a point
alone.
Standard KML ExtendedData is added to every point for complete editor
recovery:
- Fixed style block (TMC yellow pin, ATR red/green pins, and one style per
  stock OTHER pushpin color) — always emitted in full, plus the purple ATR pin
  when an ATR pin wears it, the teal DWY pin when there is a DWY pin, and one
  style per pushpin color carried in from an upload. A polygon style is added
  only when there is a polygon to wear it: the yellow one, and the teal one for
  a DWY pin's square or an area made under a DWY pin.
- An ATR pin wears the pushpin color it was given in the app — red, green or
  purple (DEV-357), set from its study options or picked by hand — and the
  export only writes it.
- A DWY pin is teal (DEV-358). Google Earth has no teal pushpin, so it is the
  stock white one with teal multiplied in — what Google Earth's own color
  picker does to an icon — and its square, and any area made under it, is
  written in teal too, border and translucent fill, as wide and as translucent
  as every other area. The area carries its color (MapPolygon.color); the
  export only writes it.
- Every style hides its balloon, so Google Earth never surfaces the metadata
  as a clickable attribute table on the placemark.
- Pins that came from an uploaded file stay in the folder that file had them
  in — rebuilt nesting and all — whatever an analyst has since done to them, so
  a client gets their own document back. Pins created in the app are filed by
  study type instead: one <Folder> per used type, in TMC → ATR → DWY → OTHER
  order. Those four are named by `study_folders` — what the analyst called them
  in the Places panel, which for ATR says what its counters have in common
  ("ATR (Volume Class)"); left out, each is called after its type.
  Every folder is <open>1</open>.
- Every placemark carries the panel's checkbox as its <visibility>: a row
  switched off in Places opens unticked in Google Earth, exactly as it would
  had it been switched off there. Nothing is left out of the file for being
  hidden — hiding is a way of looking at the map, not of editing it.
- Polygon overlays are re-emitted ring-for-ring, so an upload → edit → export
  round-trip preserves them, under the name the analyst gave them — "Untitled
  Polygon", Google Earth's own default, until somebody renames one — and
  always closed back to their first corner — the map keeps a boundary's
  closure implicit and KML does not. A pin's study area is written directly
  after that pin, and so is one drawn around a pin, inside the pin's folder;
  the rest go to a trailing "Polygons" folder.
- Paths are open LineString placemarks, named the same way ("Untitled Path"
  until renamed), drawn in whichever of the app's stock colors they were
  traced in.
- Camera markers are point placemarks wearing Google Earth's stock movie-camera
  icon, under their own names.
- Icon markers are point placemarks pointing at one of Google Earth's own stock
  icons, tinted with the color they were placed in, under their own names. One
  style per shape-and-color pair actually placed, so a map with three red cars
  on it carries one style rather than three.
- Nothing gets a folder of its own. A camera placed in the app is filed directly
  after the pin whose number it carries (CAM-001 under ATR-001), and a path drawn
  in the app directly after the camera it is nearest to — so one location reads
  as one run of placemarks:

      ATR
        ATR-001
        CAM-001
        Untitled Path

  A path or camera uploaded from a client's file is left where it was instead,
  in the folder it came in, after that folder's pins; that promise outranks the
  arrangement. Ones the app placed that pair with nothing — a camera whose number
  matches no pin, a path drawn where there is no camera — fall back to a trailing
  "Cameras" / "Paths" folder.
- An icon is filed the same two ways, minus the pairing: one uploaded from a
  client's file goes back to the folder it came in, and one placed in the app
  goes to a trailing "Icons" folder. It pairs with no pin because nothing about
  it says which pin it would be about — a car icon marks a car, not a count.
- Placemark ids: tmc-pin-001 / atr-pin-001 / dwy-pin-001 / other-pin-001 /
  source-pin-001, … numbered per type; camera-001, … for cameras; icon-001, …
  for icons.
"""
import io
import json
import re
import zipfile
from typing import Callable

from .constants import (
    ATR_PIN_STYLES,
    CAMERA_ICON_HOTSPOT,
    CAMERA_ICON_SCALE,
    CAMERA_ICON_URL,
    CAMERA_MARKER,
    DWY_PIN_PUSHPIN,
    ICON_HOTSPOT,
    ICON_MARKER,
    ICON_SCALE,
    ICON_SHAPE_PATHS,
    ICON_URL,
    KML_DWY_PIN_COLOR,
    KML_ICON_COLORS,
    KML_PATH_COLORS,
    KML_PATH_WIDTH,
    KML_POLY_BORDER,
    KML_POLY_COLORS,
    KML_POLY_FILL,
    OTHER_PIN_PRESETS,
    PUSHPIN_URL,
    SOURCE_PIN_FALLBACK_KEY,
)
from .geometry import flat_distance, js_num, point_in_ring
from .models import (
    ArrangedFolderRef,
    ExportNode,
    LatLon,
    MapCamera,
    MapIcon,
    MapPath,
    MapPolygon,
    Pin,
)
from .naming import (
    STUDY_FOLDER_TYPES,
    build_names,
    pad,
    seq_in_name,
    study_folder_names,
    visible_seq,
)


def esc_xml(s: str) -> str:
    return (
        s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")
    )


# Google Earth's default balloon renders ExtendedData as a table and turns the
# placemark name into a link. Hiding the balloon keeps the metadata readable by
# the app on re-import while leaving nothing clickable in the viewer.
HIDE_BALLOON = "<BalloonStyle><displayMode>hide</displayMode></BalloonStyle>"

# What a study area is called when nobody has named it, matching what Google
# Earth names an unlabelled shape drawn in its own editor.
POLYGON_EXPORT_NAME = "Untitled Polygon"

# And what an unnamed path is called, for the same reason.
PATH_EXPORT_NAME = "Untitled Path"

# The style id each path color is written under — one per color, so two lines of
# the same color share a style and no line has to carry one inline.
PATH_STYLE_IDS = {color: f"mapPath-{color}" for color in KML_PATH_COLORS}

# The style each area color is written under, with its (border, fill). Blank is
# the yellow every area has always worn, under the id it has always had; the
# others are named after their color, the way the path styles are.
POLYGON_STYLES = {
    "": ("mapPoly", KML_POLY_BORDER, KML_POLY_FILL),
    **{
        color: (f"mapPoly-{color}", border, fill)
        for color, (border, fill) in KML_POLY_COLORS.items()
    },
}

# Placemark ids by pin type: tmc-pin-001, atr-pin-001, … numbered per type in
# document order, whatever folder each pin ends up in.
PIN_ID_PREFIX = {
    "TMC": "tmc-pin",
    "ATR": "atr-pin",
    "DWY": "dwy-pin",
    "OTHER": "other-pin",
    "SOURCE": "source-pin",
}

# The ATR pin styles every file carries, whether it has ATR pins or not: the two
# there were before an ATR pin could be purple (DEV-357). Purple is written only
# when a pin wears it, so a document without one keeps exactly the style block
# it has always had.
ALWAYS_WRITTEN_ATR_COLORS = ("red", "grn")

# What the export writes for the panel's checkbox. Only the unticked state is
# written: visible is KML's default, and a file that said so on every placemark
# would be saying nothing, at length.
_HIDDEN = "<visibility>0</visibility>"


def _visibility(item: object) -> str:
    """The <visibility> element an item needs, right after its <name> — which
    is where the KML schema puts it — or nothing for one that is showing."""
    return "" if getattr(item, "visible", True) else _HIDDEN


def _container_of(item: object, known: set[str]) -> str:
    """Which export node an item is filed in, or "" for the document itself —
    also the answer for a plain model with no container at all, and for a
    node the request never listed."""
    key = getattr(item, "container", "") or ""
    return key if key in known else ""


def _icon_style(style_id: str, pushpin_key: str, color: str = "") -> str:
    """A stock pushpin's style — with `color` multiplied into its artwork when
    one is given, which is how the white pushpin is written teal for a DWY pin.
    <color> leads the IconStyle because that is where the KML schema puts it."""
    href = PUSHPIN_URL.format(key=pushpin_key)
    tint = f"<color>{color}</color>" if color else ""
    return (
        f'<Style id="{style_id}"><IconStyle>{tint}<scale>1.0</scale>'
        f"<Icon><href>{href}</href></Icon></IconStyle>{HIDE_BALLOON}</Style>"
    )


def _polygon_style(color: str) -> str:
    """The style one area color is written under: its border, three wide, and
    its translucent fill — the width and the opacity every area shares."""
    style_id, border, fill = POLYGON_STYLES[color]
    return (
        f'<Style id="{style_id}"><LineStyle><color>{border}</color>'
        f"<width>3</width></LineStyle><PolyStyle><color>{fill}</color>"
        f"</PolyStyle>{HIDE_BALLOON}</Style>"
    )


def _source_key(pin: Pin) -> str:
    """The stock pushpin an unclassified pin keeps from the file it came in on."""
    return pin.source_color_key or SOURCE_PIN_FALLBACK_KEY


def _point_placemark(placemark_id: str, name: str, style_url: str, pin: Pin) -> str:
    # Google Earth preserves standard KML ExtendedData. Keeping the complete
    # editor state here makes a generated KMZ a lossless, portable project
    # file while remaining compatible with other KML viewers.
    # Not where it was filed: that is the folder the placemark is written in,
    # which a re-import reads from the file's own nesting, and not the
    # checkbox, which the <visibility> below carries the way every KML reader
    # expects.
    metadata = pin.model_dump(by_alias=True, exclude={"lat", "lon", "container", "visible"})
    metadata_json = esc_xml(
        json.dumps(metadata, ensure_ascii=False, separators=(",", ":"))
    )
    # An uploaded note about the location belongs to the client, so it is
    # written back as a real <description> rather than only as our metadata.
    description = (
        f"<description>{esc_xml(pin.description)}</description>"
        if pin.description
        else ""
    )
    return (
        f'<Placemark id="{placemark_id}"><name>{esc_xml(name)}</name>'
        f"{_visibility(pin)}"
        f"{description}"
        f"<styleUrl>{style_url}</styleUrl>"
        f'<ExtendedData><Data name="ndsMappingToolPin"><value>{metadata_json}</value>'
        f"</Data></ExtendedData>"
        f"<Point><coordinates>{js_num(pin.lon)},{js_num(pin.lat)},0</coordinates></Point>"
        f"</Placemark>"
    )


def _closed_ring(ring: list[LatLon]) -> list[LatLon]:
    """The ring with its first corner repeated at the end, unless it already is.

    A KML <LinearRing> is closed by its coordinate list rather than by being a
    ring: the last coordinate has to *be* the first one. Google Earth fills an
    unclosed one anyway but strokes only the edges it was handed, so the side
    running back to the start comes out missing — an area drawn in the app
    exported as an open shape for exactly that reason. The map holds a boundary
    the way google.maps.Polygon does, as its distinct corners with the closure
    implied, and that is what reaches here.

    An uploaded ring arrives closed already, having been read out of somebody
    else's KML, and is passed through untouched. Compared exactly, not within a
    tolerance: two corners a hair apart are two corners, and closing between
    them costs an invisible edge where dropping one would move the boundary.
    """
    if len(ring) < 2 or (ring[0].lat, ring[0].lon) == (ring[-1].lat, ring[-1].lon):
        return ring
    return [*ring, ring[0]]


def _polygon_placemark(polygon: MapPolygon) -> str:
    # Re-emit an overlay's stored ring, styled with the shared style of its
    # color — the yellow one, or the teal one for an area made under a DWY pin.
    # No ExtendedData — these are display-only. Under the name the analyst gave
    # it in the Places panel, or Google Earth's own default for a shape nobody
    # has named — the same word the app uses, so a renamed area is the one
    # thing that changes.
    ring = " ".join(f"{js_num(p.lon)},{js_num(p.lat)},0" for p in _closed_ring(polygon.ring))
    name = polygon.name.strip() or POLYGON_EXPORT_NAME
    style_id = POLYGON_STYLES[polygon.color][0]
    return (
        f"<Placemark><name>{esc_xml(name)}</name>{_visibility(polygon)}"
        f"<styleUrl>#{style_id}</styleUrl><Polygon><outerBoundaryIs><LinearRing>"
        f"<coordinates>{ring}</coordinates></LinearRing></outerBoundaryIs>"
        f"</Polygon></Placemark>"
    )


def _path_placemark(path: MapPath) -> str:
    # An open line, so the coordinates are written exactly as drawn — no closing
    # point back to the start, which is what would turn it into a ring. Named
    # like the areas are: as the analyst named it, else after what Google
    # Earth calls one drawn in its own editor. <tessellate> is what makes the
    # line follow the ground rather than cutting through a hill, and is what
    # Google Earth writes for its own paths. The color the line was drawn in
    # is carried as the style it points at.
    points = " ".join(f"{js_num(p.lon)},{js_num(p.lat)},0" for p in path.points)
    style_id = PATH_STYLE_IDS[path.color]
    name = path.name.strip() or PATH_EXPORT_NAME
    return (
        f"<Placemark><name>{esc_xml(name)}</name>{_visibility(path)}"
        f"<styleUrl>#{style_id}</styleUrl><LineString><tessellate>1</tessellate>"
        f"<coordinates>{points}</coordinates></LineString></Placemark>"
    )


def _camera_placemark(placemark_id: str, camera: MapCamera) -> str:
    # A camera keeps the name it wears in the app: unlike an area, the label is
    # what identifies one camera from another once the file is open in Google
    # Earth, where they all draw with the same icon. The ExtendedData marker
    # says "this point is a camera, not a location", so a re-import brings it
    # back as one rather than reading it as somebody else's pin.
    return (
        f'<Placemark id="{placemark_id}"><name>{esc_xml(camera.name)}</name>'
        f"{_visibility(camera)}"
        f"<styleUrl>#cameraMarker</styleUrl>"
        f'<ExtendedData><Data name="{CAMERA_MARKER}"><value>1</value></Data>'
        f"</ExtendedData>"
        f"<Point><coordinates>{js_num(camera.lon)},{js_num(camera.lat)},0"
        f"</coordinates></Point></Placemark>"
    )


def _icon_style_id(shape: str, color: str) -> str:
    """The style one shape-and-color pair shares.

    Per pair rather than per icon, because that is what a style is for: fifty
    red cars are one style referenced fifty times, not fifty inline copies of
    the same four lines. Both halves are catalogue keys — MapIcon validates the
    shape and the color is a Literal — so nothing user-typed reaches this id.
    """
    return f"mapIcon-{shape}-{color}"


def _icon_marker_style(shape: str, color: str) -> str:
    href = ICON_URL.format(path=ICON_SHAPE_PATHS[shape])
    return (
        f'<Style id="{_icon_style_id(shape, color)}"><IconStyle>'
        f"<color>{KML_ICON_COLORS[color]}</color><scale>{ICON_SCALE}</scale>"
        f"<Icon><href>{href}</href></Icon>{ICON_HOTSPOT}</IconStyle>"
        f"{HIDE_BALLOON}</Style>"
    )


def _icon_placemark(placemark_id: str, icon: MapIcon) -> str:
    # An icon keeps the name it wears in the app, for the reason a camera does:
    # once the file is open in Google Earth the label is what tells two of them
    # apart. The ExtendedData carries the shape and color rather than only a
    # "this is one of ours" flag, so a re-import restores the exact icon instead
    # of having to work it back out of the style the placemark points at.
    marker = esc_xml(
        json.dumps(
            {"shape": icon.shape, "color": icon.color},
            ensure_ascii=False,
            separators=(",", ":"),
        )
    )
    return (
        f'<Placemark id="{placemark_id}"><name>{esc_xml(icon.name)}</name>'
        f"{_visibility(icon)}"
        f"<styleUrl>#{_icon_style_id(icon.shape, icon.color)}</styleUrl>"
        f'<ExtendedData><Data name="{ICON_MARKER}"><value>{marker}</value></Data>'
        f"</ExtendedData>"
        f"<Point><coordinates>{js_num(icon.lon)},{js_num(icon.lat)},0"
        f"</coordinates></Point></Placemark>"
    )


def _placed_with(item: object, container_of: Callable[[object], str]) -> Callable[[object], bool]:
    """Which candidates an item may pair with: any, unless the analyst filed
    the item by hand (`placed`), in which case only what shares its folder —
    a drag into a folder is the one arrangement the rules do not overrule."""
    if getattr(item, "manual_placement", False) or getattr(item, "manual_parent_pin_id", ""):
        return lambda _other: False
    if not getattr(item, "placed", False):
        return lambda _other: True
    here = container_of(item)
    return lambda other: container_of(other) == here


def _anywhere(_item: object) -> str:
    """The container of an item with no tree — the whole document is one."""
    return ""


def _attach_polygons(
    pins: list[Pin],
    polygons: list[MapPolygon],
    container_of: Callable[[object], str] = _anywhere,
    pin_indexes: dict[str, int] | None = None,
) -> tuple[dict[int, list[int]], list[int]]:
    """Split polygons into the ones a pin owns and the ones left over.

    A pin's study area — the square linked to it by `pin_id` — is that pin's
    wherever the two have ended up: the pin dragged on, the square resized
    until the pin no longer sits inside it, the two filed in different
    folders. The link is the pairing, so it is settled first and the geometry
    never gets a say over it; a square whose pin is not in this export pairs
    with nothing rather than with whichever pin it happens to enclose, which
    is what "linked, not guessed" has to mean at the edge. `pin_indexes` is
    the pins by client id, and a caller with no ids has no links to honour.

    An area drawn around a pin is about that pin, so it is filed with it rather
    than in a separate list at the bottom of the document where a reader has to
    match the two up by eye. The first pin (in list order) found inside a
    polygon claims it, so an area covering several pins is filed once, under the
    lowest-numbered of them. An area the analyst filed by hand looks only at
    the pins in its own folder — see _placed_with.

    Returns the claimed polygon indexes keyed by pin index — a pin's study area
    ahead of the areas drawn round it, so the square is written directly after
    its pin — plus the indexes of those that pair with nothing.
    """
    pin_indexes = pin_indexes or {}
    owned: dict[int, list[int]] = {}
    loose: list[int] = []
    unlinked: list[int] = []
    for index, polygon in enumerate(polygons):
        if not polygon.pin_id:
            unlinked.append(index)
            continue
        owner = pin_indexes.get(polygon.pin_id)
        if owner is None:
            loose.append(index)
        else:
            owned.setdefault(owner, []).append(index)
    for index in unlinked:
        polygon = polygons[index]
        allowed = _placed_with(polygon, container_of)
        owner = next(
            (
                i
                for i, pin in enumerate(pins)
                if allowed(pin) and point_in_ring(pin.lat, pin.lon, polygon.ring)
            ),
            None,
        )
        if owner is None:
            loose.append(index)
        else:
            owned.setdefault(owner, []).append(index)
    return owned, loose


def _source_folder(parts: list[str]) -> tuple[str, ...]:
    """A stored folder path as a key, with blank levels dropped. () means none."""
    return tuple(part for part in parts if part.strip())


def _attach_cameras(
    pins: list[Pin],
    names: list[str],
    cameras: list[MapCamera],
    container_of: Callable[[object], str] = _anywhere,
) -> tuple[dict[int, list[int]], list[int]]:
    """Split cameras into the ones a pin claims by number and the ones left over.

    A camera is equipment placed for a particular study location, and the number
    it wears is what says which one: CAM-001 belongs to the pin numbered 001, so
    it is written directly after that pin instead of in a folder of its own at
    the bottom of the document, where a reader would have to match the two up by
    eye. Where several pins share a number — a TMC-001 and an ATR-001 — the
    nearest one claims it, which is the pin the camera was placed at.

    Only cameras placed in the app are filed this way. One that arrived in a
    client's file keeps the folder it came in, the same promise their pins get,
    and route pins claim nothing: a route is generated whole and stays that way.

    Returns the claimed camera indexes keyed by pin index, plus the rest.
    """
    owned: dict[int, list[int]] = {}
    loose: list[int] = []
    for index, camera in enumerate(cameras):
        number = None if camera.source_folder else seq_in_name(camera.name)
        allowed = _placed_with(camera, container_of)
        candidates = (
            [
                i
                for i, pin in enumerate(pins)
                if allowed(pin)
                and pin.source_folder[:1] != ["Routes"]
                and visible_seq(pin, names[i]) == number
            ]
            if number is not None
            else []
        )
        if not candidates:
            loose.append(index)
            continue
        owner = min(
            candidates,
            key=lambda i: flat_distance(pins[i].lat, pins[i].lon, camera.lat, camera.lon),
        )
        owned.setdefault(owner, []).append(index)
    return owned, loose


def _attach_paths(
    cameras: list[MapCamera],
    paths: list[MapPath],
    container_of: Callable[[object], str] = _anywhere,
) -> tuple[dict[int, list[int]], list[int]]:
    """Split paths onto the camera each was drawn nearest to, and the rest.

    The polygon rule over again, by distance rather than containment: a line
    traced beside a camera — its field of view, the lane it watches — is about
    that camera, so it follows it wherever the camera is filed. Nearest is
    measured to the closest point on the line, not to where it happens to start.

    As for cameras, only paths drawn in the app are moved: an uploaded one goes
    back to its own folder, which is what keeps a generated route whole.
    """
    owned: dict[int, list[int]] = {}
    loose: list[int] = []
    for index, path in enumerate(paths):
        allowed = _placed_with(path, container_of)
        candidates = [i for i, camera in enumerate(cameras) if allowed(camera)]
        if path.source_folder or not candidates or not path.points:
            loose.append(index)
            continue
        owner = min(
            candidates,
            key=lambda i: min(
                flat_distance(cameras[i].lat, cameras[i].lon, point.lat, point.lon)
                for point in path.points
            ),
        )
        owned.setdefault(owner, []).append(index)
    return owned, loose


def _folder_path(pin: Pin) -> tuple[str, ...] | None:
    """Where this pin is filed: its uploaded folder, else None for a type folder.

    An unclassified pin that arrived at the top of its file has no folder of
    either kind and is written at document level, exactly as it came in.
    """
    parts = _source_folder(pin.source_folder)
    if parts:
        return parts
    return () if pin.type == "SOURCE" else None


def _render_folders(
    chunks: dict[tuple[str, ...], str],
    name_of: Callable[[tuple[str, ...]], str] | None = None,
    inside: dict[tuple[str, ...], str] | None = None,
) -> str:
    """Render an ordered {folder path: placemarks} map as nested <Folder>s.

    Paths arrive flat ("Project/North"), so every missing intermediate level is
    filled in first — an inserted parent lands ahead of its children, which is
    what makes one ordered pass enough to emit the tree.

    A folder is normally called the last part of its path. `name_of` is asked
    instead when given, because a renamed study folder is not: its path stays
    the study type so that renaming it does not move it, and only its <name>
    changes. Mirrors renderFolders() in frontend/src/arrangement.ts.

    `inside` is the analyst's own folders made inside one of these, already
    written, by the path of the folder they go in: each lands after what that
    folder holds, the way the panel draws it.
    """
    tree: dict[tuple[str, ...], str] = {}
    for path, body in chunks.items():
        for depth in range(1, len(path)):
            tree.setdefault(path[:depth], "")
        tree[path] = tree.get(path, "") + body

    def render(parent: tuple[str, ...]) -> str:
        out = ""
        for path, body in tree.items():
            if len(path) == len(parent) + 1 and path[:-1] == parent:
                name = name_of(path) if name_of else path[-1]
                out += (
                    f"<Folder><name>{esc_xml(name)}</name><open>1</open>"
                    f"{body}{render(path)}{(inside or {}).get(path, '')}</Folder>"
                )
        return out

    # Anything filed at document level comes first, above the folders — the
    # order Google Earth reads a file in.
    return tree.get((), "") + render(())


def _pin_placemark_ids(pins: list[Pin]) -> list[str]:
    """Each pin's placemark id — tmc-pin-001, atr-pin-001, … — numbered per
    type in list order, whatever folder the pin ends up in."""
    counters = {"TMC": 0, "ATR": 0, "DWY": 0, "OTHER": 0, "SOURCE": 0}
    ids: list[str] = []
    for pin in pins:
        counters[pin.type] += 1
        ids.append(f"{PIN_ID_PREFIX[pin.type]}-{pad(counters[pin.type])}")
    return ids


# A pin's own placemark, by the id _pin_placemark_ids gives it. Names, notes,
# descriptions and folder names are all escaped on the way into the document,
# so nothing but a pin can open with this.
_PIN_PLACEMARK_RE = re.compile(r'<Placemark id="([a-z]+-pin-\d+)">')


def pin_document_order(
    pins: list[Pin],
    polygons: list[MapPolygon] | None = None,
    cameras: list[MapCamera] | None = None,
    paths: list[MapPath] | None = None,
    icons: list[MapIcon] | None = None,
    nodes: list[ExportNode] | None = None,
    study_folders: dict[str, str] | None = None,
) -> list[int]:
    """The indexes of `pins` in the order the exported document lists them —
    which is the order the Places panel shows them in (DEV-366).

    Read off the document build_kml writes rather than worked out a second
    time: the arrangement has a good many rules — a client's folders, the type
    folders after them, a folder's own rows ahead of the folders inside it, and
    a client's path or camera claiming a folder before a pin fills it — and a
    copy of them kept for the CSV would be a second arrangement to drift. So
    the CSV's rows come in exactly the order Google Earth lists the KMZ's pins.
    A pin the document somehow left out still gets its row, after the rest.
    """
    kml = build_kml(pins, polygons, cameras, paths, icons, nodes, study_folders)
    index_of = {placemark_id: index for index, placemark_id in enumerate(_pin_placemark_ids(pins))}
    order = [index_of[found] for found in _PIN_PLACEMARK_RE.findall(kml) if found in index_of]
    listed = set(order)
    return order + [index for index in range(len(pins)) if index not in listed]


def build_kml(
    pins: list[Pin],
    polygons: list[MapPolygon] | None = None,
    cameras: list[MapCamera] | None = None,
    paths: list[MapPath] | None = None,
    icons: list[MapIcon] | None = None,
    nodes: list[ExportNode] | None = None,
    study_folders: dict[str, str] | None = None,
) -> str:
    """The document: the analyst's tree, each node's contents arranged.

    `nodes` are the folders of that tree (see ExportNode), and each item says
    which of them it is filed in (`container`, on the Export* models); plain
    models with neither are the whole document at top level, which is what an
    export from before the tree was written looked like. Names and placemark
    ids are given out over the whole document first, in list order, so a pin
    is TMC-004 and tmc-pin-004 wherever its folder happens to fall.

    `study_folders` is what to call the TMC, ATR, DWY and OTHER folders — see
    naming.study_folder_names, which the browser resolves over the *whole*
    document before sending, since an export of one folder would otherwise
    name it from the handful of pins inside it. Left out, each is called after
    its type, which is a document nobody has renamed anything in.
    """
    polygons = polygons or []
    cameras = cameras or []
    paths = paths or []
    icons = icons or []
    nodes = list(nodes or [])
    # A caller that sent none — an older browser, or anything posting straight
    # to the endpoint — gets the names worked out here instead. It has to be
    # one or the other: build_names below leaves out of each ATR pin's name
    # whatever its folder says for all of them, so a file whose folder had
    # been left plain "ATR" would have lost those words altogether.
    study_folders = study_folders or study_folder_names(pins)
    atr_colors = {pin.atr_color_key for pin in pins if pin.type == "ATR"}
    styles = [
        _icon_style("tmcPin", "ylw"),
        *(
            _icon_style(style_id, color)
            for color, style_id in ATR_PIN_STYLES.items()
            if color in ALWAYS_WRITTEN_ATR_COLORS or color in atr_colors
        ),
        # Only when there is a DWY pin to wear it, as with the purple ATR pin:
        # a document without one keeps exactly the style block it always had.
        *(
            [_icon_style("dwyPin", DWY_PIN_PUSHPIN, KML_DWY_PIN_COLOR)]
            if any(pin.type == "DWY" for pin in pins)
            else []
        ),
        *(_icon_style(f"otherPin-{p['key']}", p["key"]) for p in OTHER_PIN_PRESETS),
        # Only the colors actually carried in from an upload, so a project with
        # no unclassified pins produces exactly the style block it always has.
        *(
            _icon_style(f"sourcePin-{key}", key)
            for key in sorted({_source_key(p) for p in pins if p.type == "SOURCE"})
        ),
    ]
    # One style per area color actually drawn in, yellow first, so a file with
    # no area made under a DWY pin carries no teal style either.
    polygon_colors = {polygon.color for polygon in polygons}
    styles.extend(_polygon_style(color) for color in POLYGON_STYLES if color in polygon_colors)
    # One style per color actually drawn with, in palette order, so a file with
    # no red lines in it carries no red style either.
    for color, style_id in PATH_STYLE_IDS.items():
        if any(path.color == color for path in paths):
            styles.append(
                f'<Style id="{style_id}"><LineStyle><color>{KML_PATH_COLORS[color]}</color>'
                f"<width>{KML_PATH_WIDTH}</width></LineStyle>{HIDE_BALLOON}</Style>"
            )
    if cameras:
        styles.append(
            f'<Style id="cameraMarker"><IconStyle>'
            f"<scale>{CAMERA_ICON_SCALE}</scale>"
            f"<Icon><href>{CAMERA_ICON_URL}</href></Icon>"
            f"{CAMERA_ICON_HOTSPOT}</IconStyle>"
            f"{HIDE_BALLOON}</Style>"
        )
    # One style per shape-and-color pair actually placed, so a file carries
    # exactly the icon styles its icons use and no more — the same bargain the
    # path colors above make. Sorted, so the block reads the same whatever order
    # the icons happened to be dropped in.
    for pair in sorted({(icon.shape, icon.color) for icon in icons}):
        styles.append(_icon_marker_style(*pair))

    kml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document>\n  '
        + "\n  ".join(styles)
    )

    # Names and ids over the whole document, in list order, before anything is
    # filed: a pin's number is its place in its type's run across the map, not
    # within whichever folder it is written in.
    names = build_names(pins)
    pin_ids = _pin_placemark_ids(pins)
    camera_ids = [f"camera-{pad(index + 1)}" for index in range(len(cameras))]
    icon_ids = [f"icon-{pad(index + 1)}" for index in range(len(icons))]
    known = {node.key for node in nodes}

    # What goes with what, over the whole document: a study area is written
    # under the pin it is linked to and an area under the pin it encloses, a
    # camera under the pin whose number it carries, wherever each of them was
    # filed — an area drawn round an uploaded pin lands in the file's folder
    # with it, whatever folder the area itself is in. Only what paired with
    # nothing stays where it was filed.
    def where(item: object) -> str:
        return _container_of(item, known)

    # The pins by client id — what a study area's link and an explicit Places
    # parent both name. Identity stays stable across renaming and export
    # subsets; a plain Pin has no id and so can be neither.
    pin_indexes = {pin.id: i for i, pin in enumerate(pins) if getattr(pin, "id", "")}

    owned_polygons, loose_polygons = _attach_polygons(pins, polygons, where, pin_indexes)
    paths_by_camera, loose_paths = _attach_paths(cameras, paths, where)
    cameras_by_pin, loose_cameras = _attach_cameras(pins, names, cameras, where)

    # Explicit Places parents override number/geometry pairing; a missing
    # parent stays loose.
    def bind_manual(items, loose, owned=None):
        owned = {} if owned is None else owned
        for index in list(loose):
            parent = pin_indexes.get(items[index].manual_parent_pin_id)
            if parent is not None:
                owned.setdefault(parent, []).append(index)
                loose.remove(index)
        return owned

    bind_manual(polygons, loose_polygons, owned_polygons)
    bind_manual(cameras, loose_cameras, cameras_by_pin)
    paths_by_pin = bind_manual(paths, loose_paths)
    loose_icons = list(range(len(icons)))
    icons_by_pin = bind_manual(icons, loose_icons)

    # Each camera with the paths drawn beside it already attached, so wherever a
    # camera ends up — under its pin, in a client's folder, in the trailing
    # "Cameras" folder — its paths go with it rather than being filed twice over.
    path_placemarks = [_path_placemark(path) for path in paths]
    camera_blocks = [
        _camera_placemark(camera_ids[index], camera)
        + "".join(path_placemarks[i] for i in paths_by_camera.get(index, ()))
        for index, camera in enumerate(cameras)
    ]
    pin_blocks: list[str] = []
    for index, (pin, name) in enumerate(zip(pins, names)):
        if pin.type == "TMC":
            placemark = _point_placemark(pin_ids[index], name, "#tmcPin", pin)
        elif pin.type == "DWY":
            placemark = _point_placemark(pin_ids[index], name, "#dwyPin", pin)
        elif pin.type == "OTHER":
            placemark = _point_placemark(
                pin_ids[index], name, f"#otherPin-{pin.other_color_key}", pin
            )
        elif pin.type == "SOURCE":
            placemark = _point_placemark(
                pin_ids[index], name, f"#sourcePin-{_source_key(pin)}", pin
            )
        else:  # ATR
            style = f"#{ATR_PIN_STYLES[pin.atr_color_key]}"
            placemark = _point_placemark(pin_ids[index], name, style, pin)
        # This pin's study area, then any area drawn around it, follow it
        # immediately, so Google Earth lists them against the pin they belong
        # to. Still separate placemarks — the app never merges a polygon into
        # a point. Then the cameras placed for this location, each trailing
        # the paths drawn beside it: pin, area, camera, path, all under the
        # one pin and in whatever folder that pin is filed in.
        placemark += "".join(_polygon_placemark(polygons[i]) for i in owned_polygons.get(index, ()))
        placemark += "".join(camera_blocks[i] for i in cameras_by_pin.get(index, ()))
        placemark += "".join(path_placemarks[i] for i in paths_by_pin.get(index, ()))
        placemark += "".join(_icon_placemark(icon_ids[i], icons[i]) for i in icons_by_pin.get(index, ()))
        pin_blocks.append(placemark)

    def render(key: str) -> str:
        """One node's contents: its own items arranged, then its child nodes,
        each a folder holding the same again, in the order the panel lists
        them — a folder's own rows ahead of the folders inside it. A child
        made inside one of the arrangement's folders (`within`) is written in
        that folder instead, while the arrangement still makes it."""
        def filed(items: list, among: list[int] | None = None) -> list[int]:
            return [
                i
                for i, item in enumerate(items)
                if (among is None or i in among) and _container_of(item, known) == key
            ]

        children = [node for node in nodes if node.parent == key]
        written = {
            node.key: (
                f"<Folder><name>{esc_xml(node.name)}</name><open>1</open>"
                f"{render(node.key)}</Folder>"
            )
            for node in children
        }
        inside: dict[tuple[bool, tuple[str, ...]], str] = {}
        for node in children:
            if node.within:
                spot = _arranged_spot(node.within)
                inside[spot] = inside.get(spot, "") + written[node.key]

        body, placed = _file(
            filed(pins),
            pins,
            pin_blocks,
            filed(polygons, loose_polygons),
            polygons,
            filed(cameras, loose_cameras),
            cameras,
            camera_blocks,
            filed(paths, loose_paths),
            paths,
            path_placemarks,
            filed(icons, loose_icons),
            icons,
            icon_ids,
            study_folders,
            inside,
        )
        for node in children:
            if not (node.within and _arranged_spot(node.within) in placed):
                body += written[node.key]
        return body

    return kml + render("") + "</Document></kml>"


def _file(
    pin_indexes: list[int],
    pins: list[Pin],
    pin_blocks: list[str],
    polygon_indexes: list[int],
    polygons: list[MapPolygon],
    camera_indexes: list[int],
    cameras: list[MapCamera],
    camera_blocks: list[str],
    path_indexes: list[int],
    paths: list[MapPath],
    path_placemarks: list[str],
    icon_indexes: list[int],
    icons: list[MapIcon],
    icon_ids: list[str],
    study_folders: dict[str, str] | None = None,
    inside: dict[tuple[bool, tuple[str, ...]], str] | None = None,
) -> tuple[str, set[tuple[bool, tuple[str, ...]]]]:
    """One folder's worth of items, filed as the module docstring says.

    Handed the pins filed in the folder — each already a block carrying
    whatever paired with it, from wherever that was filed — and the areas,
    cameras and paths filed here that paired with nothing. Pins go first, in
    the client's own folders or the type folders; the leftovers follow, in
    their own uploaded folders or the trailing ones. frontend/src/arrangement.ts
    draws the same arrangement, and must go on doing so.

    `inside` is the analyst's own folders made inside one of these, already
    written, by `_arranged_spot`; each goes in after what its folder holds.
    Hands back the document and the spots that were there to take them — a
    folder whose spot was not is the caller's to write elsewhere.
    """
    inside = inside or {}
    placed: set[tuple[bool, tuple[str, ...]]] = set()
    # Uploaded folders, in the order the file introduced them, and the app's own
    # per-type folders. Kept apart so the type folders stay at the end of the
    # document in their fixed TMC → ATR → DWY → OTHER order.
    uploaded: dict[tuple[str, ...], str] = {}
    folders = {kind: "" for kind in STUDY_FOLDER_TYPES}
    # Which paths a client's own items claimed — every level of them, since a
    # file with an "ATR/North" folder in it brings an "ATR" of its own, and
    # that folder is theirs. A type folder the client also named is one folder
    # and it is theirs, so the analyst's name for the app's does not land on
    # it. Mirrors clientKeys in frontend/src/arrangement.ts.
    client_paths: set[tuple[str, ...]] = set()

    def claim(path: tuple[str, ...]) -> None:
        for depth in range(1, len(path) + 1):
            client_paths.add(path[:depth])

    for index in pin_indexes:
        path = () if pins[index].manual_placement else _folder_path(pins[index])
        if path is None:
            folders[pins[index].type] += pin_blocks[index]
        else:
            claim(path)
            uploaded[path] = uploaded.get(path, "") + pin_blocks[index]

    # Whatever the pairing did not place. A path or camera that arrived in a
    # folder of the client's own goes back into it, after that folder's pins —
    # the same promise the pins get, that a file comes back as the document it
    # was. Ones drawn in the app that paired with nothing have no folder to go
    # back to and are gathered at the end instead.
    app_paths: list[str] = []
    for index in path_indexes:
        if paths[index].manual_placement:
            uploaded[()] = uploaded.get((), "") + path_placemarks[index]
            continue
        folder = _source_folder(paths[index].source_folder)
        if folder:
            claim(folder)
            uploaded[folder] = uploaded.get(folder, "") + path_placemarks[index]
        else:
            app_paths.append(path_placemarks[index])

    app_cameras: list[str] = []
    for index in camera_indexes:
        if cameras[index].manual_placement:
            uploaded[()] = uploaded.get((), "") + camera_blocks[index]
            continue
        folder = _source_folder(cameras[index].source_folder)
        if folder:
            claim(folder)
            uploaded[folder] = uploaded.get(folder, "") + camera_blocks[index]
        else:
            app_cameras.append(camera_blocks[index])

    # Icons take the same two roads, without the pairing step the cameras go
    # through first: one that arrived in a client's folder goes back into it,
    # and one placed here has none to go back to.
    app_icons: list[str] = []
    for index in icon_indexes:
        placemark = _icon_placemark(icon_ids[index], icons[index])
        if icons[index].manual_placement:
            uploaded[()] = uploaded.get((), "") + placemark
            continue
        folder = _source_folder(icons[index].source_folder)
        if folder:
            claim(folder)
            uploaded[folder] = uploaded.get(folder, "") + placemark
        else:
            app_icons.append(placemark)

    for folder_name in STUDY_FOLDER_TYPES:
        if folders[folder_name]:
            key = (folder_name,)
            uploaded[key] = uploaded.get(key, "") + folders[folder_name]

    for index in polygon_indexes:
        if polygons[index].manual_placement:
            uploaded[()] = uploaded.get((), "") + _polygon_placemark(polygons[index])
    polygon_indexes = [i for i in polygon_indexes if not polygons[i].manual_placement]

    # A study folder wears the name the analyst gave it; everything else is
    # called after the last level of its path. A path a client's own folder
    # claimed is theirs even when it shares a study type's name, which is what
    # keeps an uploaded "ATR" folder reading as the client wrote it.
    def name_of(path: tuple[str, ...]) -> str:
        if len(path) == 1 and path[0] in STUDY_FOLDER_TYPES and path not in client_paths:
            return (study_folders or {}).get(path[0]) or path[0]
        return path[-1]

    # The analyst's folders made inside a client's or a type folder, for the
    # ones this container still has — every level of every path, since an
    # "ATR/North" brings an "ATR" with it.
    present = {path[:depth] for path in uploaded for depth in range(1, len(path) + 1)}
    nested: dict[tuple[str, ...], str] = {}
    for (trailing, path), written in inside.items():
        if not trailing and path in present:
            nested[path] = written
            placed.add((trailing, path))

    kml = _render_folders(uploaded, name_of, nested)

    def trailing_folder(name: str, body: str) -> str:
        """One of the trailing folders, with whatever the analyst made in it."""
        spot = (True, (name,))
        if spot in inside:
            placed.add(spot)
        return f"<Folder><name>{name}</name><open>1</open>{body}{inside.get(spot, '')}</Folder>"

    if polygon_indexes:
        placemarks = "".join(_polygon_placemark(polygons[i]) for i in polygon_indexes)
        kml += trailing_folder("Polygons", placemarks)

    if app_paths:
        kml += trailing_folder("Paths", "".join(app_paths))

    if app_cameras:
        # The fallback for a camera whose number matches no pin — it still has to
        # go somewhere, and the end of the document is where it can be found
        # without interrupting the pin tree a client reads top to bottom.
        kml += trailing_folder("Cameras", "".join(app_cameras))

    if app_icons:
        # Icons placed in the app, gathered where the cameras are and for the
        # same reason: the end of the document, clear of the pin tree a client
        # reads top to bottom, and in one folder they can be switched off from.
        kml += trailing_folder("Icons", "".join(app_icons))

    return kml, placed


def _arranged_spot(within: ArrangedFolderRef) -> tuple[bool, tuple[str, ...]]:
    """Where in a node's arrangement a folder made inside one of its folders
    goes: a trailing folder by its name, any other by its path. A client's
    folder and a type folder of the same path are one folder (see _file), so
    the two roles are one spot — which keeps a folder made inside the app's
    "ATR" there once a client's file brings an "ATR" of its own."""
    return (within.role == "trailing", tuple(within.path))


def build_kmz(
    pins: list[Pin],
    polygons: list[MapPolygon] | None = None,
    cameras: list[MapCamera] | None = None,
    paths: list[MapPath] | None = None,
    icons: list[MapIcon] | None = None,
    nodes: list[ExportNode] | None = None,
    study_folders: dict[str, str] | None = None,
) -> bytes:
    """Zip the KML as doc.kml (stored, like JSZip's default in the macro)."""
    kml = build_kml(pins, polygons, cameras, paths, icons, nodes, study_folders)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_STORED) as archive:
        archive.writestr("doc.kml", kml)
    return buffer.getvalue()
