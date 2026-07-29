"""KML/KMZ generation for Google Earth and lossless app re-imports.

Every pin is exported as a point placemark only — the app never generates a
polygon. Standard KML ExtendedData is added to every point for complete editor
recovery:
- Fixed style block (TMC yellow pin, ATR red/green pins, and one style per
  stock OTHER pushpin color) — always emitted in full. A polygon style is added
  only when there are uploaded polygons to preserve.
- Every style hides its balloon, so Google Earth never surfaces the metadata
  as a clickable attribute table on the placemark.
- One <Folder> per used type, in TMC → ATR → OTHER order, each <open>1</open>.
- Polygon overlays are re-emitted ring-for-ring, so an upload → edit → export
  round-trip preserves them, but always under the name "Untitled Polygon". One
  drawn around a pin is written directly after that pin inside its type folder;
  the rest go to a trailing "Polygons" folder.
- Placemark ids: tmc-pin-001 / atr-pin-001 / other-pin-001, … numbered per type.
"""
import io
import json
import zipfile

from .constants import (
    KML_POLY_BORDER,
    KML_POLY_FILL,
    OTHER_PIN_PRESETS,
    PUSHPIN_URL,
)
from .geometry import js_num, point_in_ring
from .models import MapPolygon, Pin
from .naming import build_names, pad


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


def _icon_style(style_id: str, pushpin_key: str) -> str:
    href = PUSHPIN_URL.format(key=pushpin_key)
    return (
        f'<Style id="{style_id}"><IconStyle><scale>1.0</scale>'
        f"<Icon><href>{href}</href></Icon></IconStyle>{HIDE_BALLOON}</Style>"
    )


def _point_placemark(placemark_id: str, name: str, style_url: str, pin: Pin) -> str:
    # Google Earth preserves standard KML ExtendedData. Keeping the complete
    # editor state here makes a generated KMZ a lossless, portable project
    # file while remaining compatible with other KML viewers.
    metadata = pin.model_dump(by_alias=True, exclude={"lat", "lon"})
    metadata_json = esc_xml(
        json.dumps(metadata, ensure_ascii=False, separators=(",", ":"))
    )
    return (
        f'<Placemark id="{placemark_id}"><name>{esc_xml(name)}</name>'
        f"<styleUrl>{style_url}</styleUrl>"
        f'<ExtendedData><Data name="ndsMappingToolPin"><value>{metadata_json}</value>'
        f"</Data></ExtendedData>"
        f"<Point><coordinates>{js_num(pin.lon)},{js_num(pin.lat)},0</coordinates></Point>"
        f"</Placemark>"
    )


def _polygon_placemark(polygon: MapPolygon) -> str:
    # Re-emit an overlay's stored ring, styled with the shared polygon style. No
    # ExtendedData — these are display-only. Every area exports under the same
    # name: "Area 1", "Area 2", … are labels for picking one out in the app's
    # own list, and carrying them into Google Earth would only clutter the tree
    # beside the pin the area is filed under.
    ring = " ".join(f"{js_num(p.lon)},{js_num(p.lat)},0" for p in polygon.ring)
    return (
        f"<Placemark><name>{POLYGON_EXPORT_NAME}</name>"
        f"<styleUrl>#mapPoly</styleUrl><Polygon><outerBoundaryIs><LinearRing>"
        f"<coordinates>{ring}</coordinates></LinearRing></outerBoundaryIs>"
        f"</Polygon></Placemark>"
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


def build_kml(pins: list[Pin], polygons: list[MapPolygon] | None = None) -> str:
    polygons = polygons or []
    styles = [
        _icon_style("tmcPin", "ylw"),
        _icon_style("atrPinRed", "red"),
        _icon_style("atrPinGreen", "grn"),
        *(_icon_style(f"otherPin-{p['key']}", p["key"]) for p in OTHER_PIN_PRESETS),
    ]
    if polygons:
        styles.append(
            f'<Style id="mapPoly"><LineStyle><color>{KML_POLY_BORDER}</color>'
            f"<width>3</width></LineStyle><PolyStyle><color>{KML_POLY_FILL}</color>"
            f"</PolyStyle>{HIDE_BALLOON}</Style>"
        )

    kml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document>\n  '
        + "\n  ".join(styles)
    )

    names = build_names(pins)
    counters = {"TMC": 0, "ATR": 0, "OTHER": 0}
    folders = {"TMC": "", "ATR": "", "OTHER": ""}
    owned, loose = _attach_polygons(pins, polygons)

    for index, (pin, name) in enumerate(zip(pins, names)):
        counters[pin.type] += 1
        n = pad(counters[pin.type])

        if pin.type == "TMC":
            folders["TMC"] += _point_placemark(f"tmc-pin-{n}", name, "#tmcPin", pin)
        elif pin.type == "OTHER":
            folders["OTHER"] += _point_placemark(
                f"other-pin-{n}", name, f"#otherPin-{pin.other_color_key}", pin
            )
        else:  # ATR
            style = "#atrPinGreen" if pin.speed_request else "#atrPinRed"
            folders["ATR"] += _point_placemark(f"atr-pin-{n}", name, style, pin)

        # Any area drawn around this pin follows it immediately, so Google
        # Earth lists it against the pin it belongs to. Still a separate
        # placemark — the app never merges a polygon into a point.
        folders[pin.type] += "".join(_polygon_placemark(p) for p in owned.get(index, ()))

    for folder_name in ("TMC", "ATR", "OTHER"):
        if folders[folder_name]:
            kml += (
                f"<Folder><name>{folder_name}</name><open>1</open>"
                f"{folders[folder_name]}</Folder>"
            )

    if loose:
        placemarks = "".join(_polygon_placemark(poly) for poly in loose)
        kml += f"<Folder><name>Polygons</name><open>1</open>{placemarks}</Folder>"

    return kml + "</Document></kml>"


def build_kmz(pins: list[Pin], polygons: list[MapPolygon] | None = None) -> bytes:
    """Zip the KML as doc.kml (stored, like JSZip's default in the macro)."""
    kml = build_kml(pins, polygons)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_STORED) as archive:
        archive.writestr("doc.kml", kml)
    return buffer.getvalue()
