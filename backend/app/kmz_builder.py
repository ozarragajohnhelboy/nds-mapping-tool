"""KML/KMZ generation for Google Earth and lossless app re-imports.

The visible output remains compatible with the existing HTML macro, with
standard KML ExtendedData added to every point for complete editor recovery:
- Fixed style block (TMC yellow pin, ATR red/green pins, TMC polygon style,
  and one style per stock OTHER pushpin color) — always emitted in full.
- Every style hides its balloon, so Google Earth never surfaces the metadata
  as a clickable attribute table on the placemark.
- One <Folder> per used type, in TMC → ATR → OTHER order, each <open>1</open>.
- TMC pins get a companion 50 m square polygon named "Untitled Polygon".
- Placemark ids: tmc-pin-001 / tmc-poly-001 / atr-pin-001 / other-pin-001, …
  numbered per type.
"""
import io
import json
import zipfile

from .constants import (
    DEFAULT_POLYGON_RADIUS,
    KML_TMC_BORDER,
    KML_TMC_FILL,
    OTHER_PIN_PRESETS,
    PUSHPIN_URL,
)
from .geometry import js_num, square_ring_coords
from .models import Pin
from .naming import build_names, pad


def esc_xml(s: str) -> str:
    return (
        s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")
    )


# Google Earth's default balloon renders ExtendedData as a table and turns the
# placemark name into a link. Hiding the balloon keeps the metadata readable by
# the app on re-import while leaving nothing clickable in the viewer.
HIDE_BALLOON = "<BalloonStyle><displayMode>hide</displayMode></BalloonStyle>"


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


def build_kml(pins: list[Pin], radius_m: float = DEFAULT_POLYGON_RADIUS) -> str:
    styles = [
        _icon_style("tmcPin", "ylw"),
        _icon_style("atrPinRed", "red"),
        _icon_style("atrPinGreen", "grn"),
        f'<Style id="tmcPoly"><LineStyle><color>{KML_TMC_BORDER}</color><width>3</width>'
        f"</LineStyle><PolyStyle><color>{KML_TMC_FILL}</color></PolyStyle>"
        f"{HIDE_BALLOON}</Style>",
        *(_icon_style(f"otherPin-{p['key']}", p["key"]) for p in OTHER_PIN_PRESETS),
    ]

    kml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document>\n  '
        + "\n  ".join(styles)
    )

    names = build_names(pins)
    counters = {"TMC": 0, "ATR": 0, "OTHER": 0}
    folders = {"TMC": "", "ATR": "", "OTHER": ""}

    for pin, name in zip(pins, names):
        counters[pin.type] += 1
        n = pad(counters[pin.type])

        if pin.type == "TMC":
            folders["TMC"] += _point_placemark(f"tmc-pin-{n}", name, "#tmcPin", pin)
            ring = square_ring_coords(pin.lat, pin.lon, radius_m)
            folders["TMC"] += (
                f'<Placemark id="tmc-poly-{n}"><name>Untitled Polygon</name>'
                f"<styleUrl>#tmcPoly</styleUrl><Polygon><outerBoundaryIs><LinearRing>"
                f"<coordinates>{ring}</coordinates></LinearRing></outerBoundaryIs>"
                f"</Polygon></Placemark>"
            )
        elif pin.type == "OTHER":
            folders["OTHER"] += _point_placemark(
                f"other-pin-{n}", name, f"#otherPin-{pin.other_color_key}", pin
            )
        else:  # ATR — pin only, never a polygon
            style = "#atrPinGreen" if pin.speed_request else "#atrPinRed"
            folders["ATR"] += _point_placemark(f"atr-pin-{n}", name, style, pin)

    for folder_name in ("TMC", "ATR", "OTHER"):
        if folders[folder_name]:
            kml += (
                f"<Folder><name>{folder_name}</name><open>1</open>"
                f"{folders[folder_name]}</Folder>"
            )

    return kml + "</Document></kml>"


def build_kmz(pins: list[Pin], radius_m: float = DEFAULT_POLYGON_RADIUS) -> bytes:
    """Zip the KML as doc.kml (stored, like JSZip's default in the macro)."""
    kml = build_kml(pins, radius_m)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_STORED) as archive:
        archive.writestr("doc.kml", kml)
    return buffer.getvalue()
