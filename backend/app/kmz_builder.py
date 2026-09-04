"""KML/KMZ generation for Google Earth and lossless app re-imports.

Every pin is exported as a point placemark only — the app never generates a
polygon. Standard KML ExtendedData is added to every point for complete editor
recovery:
- Fixed style block (TMC yellow pin, ATR red/green pins, and one style per
  stock OTHER pushpin color) — always emitted in full, plus one style per
  pushpin color carried in from an upload. A polygon style is added only when
  there are uploaded polygons to preserve.
- Every style hides its balloon, so Google Earth never surfaces the metadata
  as a clickable attribute table on the placemark.
- Pins that came from an uploaded file stay in the folder that file had them
  in — rebuilt nesting and all — whatever an analyst has since done to them, so
  a client gets their own document back. Pins created in the app are filed by
  study type instead: one <Folder> per used type, in TMC → ATR → OTHER order.
  Every folder is <open>1</open>.
- Polygon overlays are re-emitted ring-for-ring, so an upload → edit → export
  round-trip preserves them, but always under the name "Untitled Polygon", and
  always closed back to their first corner — the map keeps a boundary's closure
  implicit and KML does not. One drawn around a pin is written directly after
  that pin inside its type folder; the rest go to a trailing "Polygons" folder.
- Paths are open LineString placemarks, always named "Untitled Path", drawn in
  whichever of the app's stock colors they were traced in.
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
- Placemark ids: tmc-pin-001 / atr-pin-001 / other-pin-001 / source-pin-001, …
  numbered per type; camera-001, … for cameras; icon-001, … for icons.
"""
import io
import json
import zipfile

from .constants import (
    CAMERA_ICON_HOTSPOT,
    CAMERA_ICON_SCALE,
    CAMERA_ICON_URL,
    CAMERA_MARKER,
    ICON_HOTSPOT,
    ICON_MARKER,
    ICON_SCALE,
    ICON_SHAPE_PATHS,
    ICON_URL,
    KML_ICON_COLORS,
    KML_PATH_COLORS,
    KML_PATH_WIDTH,
    KML_POLY_BORDER,
    KML_POLY_FILL,
    OTHER_PIN_PRESETS,
    PUSHPIN_URL,
    SOURCE_PIN_FALLBACK_KEY,
)
from .geometry import flat_distance, js_num, point_in_ring
from .models import LatLon, MapCamera, MapIcon, MapPath, MapPolygon, Pin
from .naming import build_names, pad, seq_in_name, visible_seq


def esc_xml(s: str) -> str:
    return (
        s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")
    )


# Google Earth's default balloon renders ExtendedData as a table and turns the
# placemark name into a link. Hiding the balloon keeps the metadata readable by
# the app on re-import while leaving nothing clickable in the viewer.
HIDE_BALLOON = "<BalloonStyle><displayMode>hide</displayMode></BalloonStyle>"

# What every exported study area is called, matching what Google Earth names an
# unlabelled shape drawn in its own editor.
POLYGON_EXPORT_NAME = "Untitled Polygon"

# And what an unlabelled path is called, for the same reason.
PATH_EXPORT_NAME = "Untitled Path"

# The style id each path color is written under — one per color, so two lines of
# the same color share a style and no line has to carry one inline.
PATH_STYLE_IDS = {color: f"mapPath-{color}" for color in KML_PATH_COLORS}


def _icon_style(style_id: str, pushpin_key: str) -> str:
    href = PUSHPIN_URL.format(key=pushpin_key)
    return (
        f'<Style id="{style_id}"><IconStyle><scale>1.0</scale>'
        f"<Icon><href>{href}</href></Icon></IconStyle>{HIDE_BALLOON}</Style>"
    )


def _source_key(pin: Pin) -> str:
    """The stock pushpin an unclassified pin keeps from the file it came in on."""
    return pin.source_color_key or SOURCE_PIN_FALLBACK_KEY


def _point_placemark(placemark_id: str, name: str, style_url: str, pin: Pin) -> str:
    # Google Earth preserves standard KML ExtendedData. Keeping the complete
    # editor state here makes a generated KMZ a lossless, portable project
    # file while remaining compatible with other KML viewers.
    metadata = pin.model_dump(by_alias=True, exclude={"lat", "lon"})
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
    # Re-emit an overlay's stored ring, styled with the shared polygon style. No
    # ExtendedData — these are display-only. Every area exports under the same
    # name: "Area 1", "Area 2", … are labels for picking one out in the app's
    # own list, and carrying them into Google Earth would only clutter the tree
    # beside the pin the area is filed under.
    ring = " ".join(f"{js_num(p.lon)},{js_num(p.lat)},0" for p in _closed_ring(polygon.ring))
    return (
        f"<Placemark><name>{POLYGON_EXPORT_NAME}</name>"
        f"<styleUrl>#mapPoly</styleUrl><Polygon><outerBoundaryIs><LinearRing>"
        f"<coordinates>{ring}</coordinates></LinearRing></outerBoundaryIs>"
        f"</Polygon></Placemark>"
    )


def _path_placemark(path: MapPath) -> str:
    # An open line, so the coordinates are written exactly as drawn — no closing
    # point back to the start, which is what would turn it into a ring. Named
    # like the areas are, after what Google Earth calls one drawn in its own
    # editor. <tessellate> is what makes the line follow the ground rather than
    # cutting through a hill, and is what Google Earth writes for its own paths.
    # The color the line was drawn in is carried as the style it points at.
    points = " ".join(f"{js_num(p.lon)},{js_num(p.lat)},0" for p in path.points)
    style_id = PATH_STYLE_IDS[path.color]
    return (
        f"<Placemark><name>{PATH_EXPORT_NAME}</name>"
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
        f"<styleUrl>#{_icon_style_id(icon.shape, icon.color)}</styleUrl>"
        f'<ExtendedData><Data name="{ICON_MARKER}"><value>{marker}</value></Data>'
        f"</ExtendedData>"
        f"<Point><coordinates>{js_num(icon.lon)},{js_num(icon.lat)},0"
        f"</coordinates></Point></Placemark>"
    )


def _attach_polygons(
    pins: list[Pin], polygons: list[MapPolygon]
) -> tuple[dict[int, list[MapPolygon]], list[MapPolygon]]:
    """Split polygons into the ones a pin sits inside and the ones left over.

    An area drawn around a pin is about that pin, so it is filed with it rather
    than in a separate list at the bottom of the document where a reader has to
    match the two up by eye. The first pin (in list order) found inside a
    polygon claims it, so an area covering several pins is filed once, under the
    lowest-numbered of them.

    Returns the claimed polygons keyed by pin index, plus those enclosing no pin.
    """
    owned: dict[int, list[MapPolygon]] = {}
    loose: list[MapPolygon] = []
    for polygon in polygons:
        owner = next(
            (i for i, pin in enumerate(pins) if point_in_ring(pin.lat, pin.lon, polygon.ring)),
            None,
        )
        if owner is None:
            loose.append(polygon)
        else:
            owned.setdefault(owner, []).append(polygon)
    return owned, loose


def _source_folder(parts: list[str]) -> tuple[str, ...]:
    """A stored folder path as a key, with blank levels dropped. () means none."""
    return tuple(part for part in parts if part.strip())


def _attach_cameras(
    pins: list[Pin], names: list[str], cameras: list[MapCamera]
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
        candidates = (
            [
                i
                for i, pin in enumerate(pins)
                if pin.source_folder[:1] != ["Routes"] and visible_seq(pin, names[i]) == number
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
    cameras: list[MapCamera], paths: list[MapPath]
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
        if path.source_folder or not cameras or not path.points:
            loose.append(index)
            continue
        owner = min(
            range(len(cameras)),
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


def _render_folders(chunks: dict[tuple[str, ...], str]) -> str:
    """Render an ordered {folder path: placemarks} map as nested <Folder>s.

    Paths arrive flat ("Project/North"), so every missing intermediate level is
    filled in first — an inserted parent lands ahead of its children, which is
    what makes one ordered pass enough to emit the tree.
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
                out += (
                    f"<Folder><name>{esc_xml(path[-1])}</name><open>1</open>"
                    f"{body}{render(path)}</Folder>"
                )
        return out

    # Anything filed at document level comes first, above the folders — the
    # order Google Earth reads a file in.
    return tree.get((), "") + render(())


def build_kml(
    pins: list[Pin],
    polygons: list[MapPolygon] | None = None,
    cameras: list[MapCamera] | None = None,
    paths: list[MapPath] | None = None,
    icons: list[MapIcon] | None = None,
) -> str:
    polygons = polygons or []
    cameras = cameras or []
    paths = paths or []
    icons = icons or []
    styles = [
        _icon_style("tmcPin", "ylw"),
        _icon_style("atrPinRed", "red"),
        _icon_style("atrPinGreen", "grn"),
        *(_icon_style(f"otherPin-{p['key']}", p["key"]) for p in OTHER_PIN_PRESETS),
        # Only the colors actually carried in from an upload, so a project with
        # no unclassified pins produces exactly the style block it always has.
        *(
            _icon_style(f"sourcePin-{key}", key)
            for key in sorted({_source_key(p) for p in pins if p.type == "SOURCE"})
        ),
    ]
    if polygons:
        styles.append(
            f'<Style id="mapPoly"><LineStyle><color>{KML_POLY_BORDER}</color>'
            f"<width>3</width></LineStyle><PolyStyle><color>{KML_POLY_FILL}</color>"
            f"</PolyStyle>{HIDE_BALLOON}</Style>"
        )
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

    names = build_names(pins)
    counters = {"TMC": 0, "ATR": 0, "OTHER": 0, "SOURCE": 0}
    # Uploaded folders, in the order the file introduced them, and the app's own
    # per-type folders. Kept apart so the type folders stay at the end of the
    # document in their fixed TMC → ATR → OTHER order.
    uploaded: dict[tuple[str, ...], str] = {}
    folders = {"TMC": "", "ATR": "", "OTHER": ""}
    owned, loose = _attach_polygons(pins, polygons)

    # Each camera with the paths drawn beside it already attached, so wherever a
    # camera ends up — under its pin, in a client's folder, in the trailing
    # "Cameras" folder — its paths go with it rather than being filed twice over.
    path_placemarks = [_path_placemark(path) for path in paths]
    paths_by_camera, loose_paths = _attach_paths(cameras, paths)
    camera_blocks = [
        _camera_placemark(f"camera-{pad(index + 1)}", camera)
        + "".join(path_placemarks[i] for i in paths_by_camera.get(index, ()))
        for index, camera in enumerate(cameras)
    ]
    cameras_by_pin, loose_cameras = _attach_cameras(pins, names, cameras)

    for index, (pin, name) in enumerate(zip(pins, names)):
        counters[pin.type] += 1
        n = pad(counters[pin.type])

        if pin.type == "TMC":
            placemark = _point_placemark(f"tmc-pin-{n}", name, "#tmcPin", pin)
        elif pin.type == "OTHER":
            placemark = _point_placemark(
                f"other-pin-{n}", name, f"#otherPin-{pin.other_color_key}", pin
            )
        elif pin.type == "SOURCE":
            placemark = _point_placemark(
                f"source-pin-{n}", name, f"#sourcePin-{_source_key(pin)}", pin
            )
        else:  # ATR
            style = "#atrPinGreen" if pin.speed_request else "#atrPinRed"
            placemark = _point_placemark(f"atr-pin-{n}", name, style, pin)

        # Any area drawn around this pin follows it immediately, so Google
        # Earth lists it against the pin it belongs to. Still a separate
        # placemark — the app never merges a polygon into a point.
        placemark += "".join(_polygon_placemark(p) for p in owned.get(index, ()))
        # Then the cameras placed for this location, each trailing the paths
        # drawn beside it: pin, area, camera, path, all under the one pin and in
        # whatever folder that pin is filed in.
        placemark += "".join(camera_blocks[i] for i in cameras_by_pin.get(index, ()))

        path = _folder_path(pin)
        if path is None:
            folders[pin.type] += placemark
        else:
            uploaded[path] = uploaded.get(path, "") + placemark

    # Whatever the arrangement above did not place. A path or camera that
    # arrived in a folder of the client's own goes back into it, after that
    # folder's pins — the same promise the pins get, that a file comes back as
    # the document it was. Ones drawn in the app that paired with nothing have no
    # folder to go back to and are gathered at the end instead.
    app_paths: list[str] = []
    for index in loose_paths:
        folder = _source_folder(paths[index].source_folder)
        if folder:
            uploaded[folder] = uploaded.get(folder, "") + path_placemarks[index]
        else:
            app_paths.append(path_placemarks[index])

    app_cameras: list[str] = []
    for index in loose_cameras:
        folder = _source_folder(cameras[index].source_folder)
        if folder:
            uploaded[folder] = uploaded.get(folder, "") + camera_blocks[index]
        else:
            app_cameras.append(camera_blocks[index])

    # Icons take the same two roads, without the pairing step the cameras go
    # through first: one that arrived in a client's folder goes back into it,
    # and one placed here has none to go back to.
    app_icons: list[str] = []
    for index, icon in enumerate(icons):
        placemark = _icon_placemark(f"icon-{pad(index + 1)}", icon)
        folder = _source_folder(icon.source_folder)
        if folder:
            uploaded[folder] = uploaded.get(folder, "") + placemark
        else:
            app_icons.append(placemark)

    for folder_name in ("TMC", "ATR", "OTHER"):
        if folders[folder_name]:
            key = (folder_name,)
            uploaded[key] = uploaded.get(key, "") + folders[folder_name]

    kml += _render_folders(uploaded)

    if loose:
        placemarks = "".join(_polygon_placemark(poly) for poly in loose)
        kml += f"<Folder><name>Polygons</name><open>1</open>{placemarks}</Folder>"

    if app_paths:
        kml += f"<Folder><name>Paths</name><open>1</open>{''.join(app_paths)}</Folder>"

    if app_cameras:
        # The fallback for a camera whose number matches no pin — it still has to
        # go somewhere, and the end of the document is where it can be found
        # without interrupting the pin tree a client reads top to bottom.
        kml += (
            f"<Folder><name>Cameras</name><open>1</open>"
            f"{''.join(app_cameras)}</Folder>"
        )

    if app_icons:
        # Icons placed in the app, gathered where the cameras are and for the
        # same reason: the end of the document, clear of the pin tree a client
        # reads top to bottom, and in one folder they can be switched off from.
        kml += (
            f"<Folder><name>Icons</name><open>1</open>{''.join(app_icons)}</Folder>"
        )

    return kml + "</Document></kml>"


def build_kmz(
    pins: list[Pin],
    polygons: list[MapPolygon] | None = None,
    cameras: list[MapCamera] | None = None,
    paths: list[MapPath] | None = None,
    icons: list[MapIcon] | None = None,
) -> bytes:
    """Zip the KML as doc.kml (stored, like JSZip's default in the macro)."""
    kml = build_kml(pins, polygons, cameras, paths, icons)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_STORED) as archive:
        archive.writestr("doc.kml", kml)
    return buffer.getvalue()
