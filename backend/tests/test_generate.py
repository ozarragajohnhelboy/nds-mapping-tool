"""Golden test: the Python engine reproduces the old HTML macro's point output.

`Sample v3/Sample Output No Changes` was produced by the original macro by
uploading `Sample v3/Sample Input` and clicking Generate with every setting
left at its default. We replay exactly that flow and compare doc.kml.

The one intentional divergence from the macro is that the app no longer emits
the TMC "Untitled Polygon" study-area square (or its tmcPoly style); the golden
file has had those placemarks and that style removed to match. Everything else
— point placemarks, names, folders, coordinates — must still match the macro.

Floats are canonicalized to 8 decimal places before comparison because the
coordinates can differ in the last ULP (~1e-13) between V8's libm and Python's.
"""
import io
import re
import zipfile

from app.kml_io import parse_kml_text, parse_kmz_bytes
from app.kmz_builder import build_kml, build_kmz
from app.models import LatLon, MapPolygon, Pin

FLOAT_RE = re.compile(r"-?\d+\.\d+")
EDITOR_METADATA_RE = re.compile(r"<ExtendedData>.*?</ExtendedData>")
HIDE_BALLOON_RE = re.compile(r"<BalloonStyle>.*?</BalloonStyle>")


def canon(text: str) -> str:
    return FLOAT_RE.sub(lambda m: f"{float(m.group()):.8f}", text)


def test_golden_roundtrip_matches_macro_output(sample_input_kmz, expected_doc_kml):
    pins, _polygons, skipped = parse_kmz_bytes(sample_input_kmz)
    assert skipped == 0
    generated = build_kml(pins)
    # The visible Google Earth structure remains compatible with the macro;
    # v4 adds standard KML ExtendedData so edited pins can be re-imported, plus
    # a BalloonStyle that keeps that metadata out of the Google Earth popup.
    generated_without_metadata = HIDE_BALLOON_RE.sub(
        "", EDITOR_METADATA_RE.sub("", generated)
    )
    assert canon(generated_without_metadata) == canon(expected_doc_kml)


def test_kmz_is_valid_zip_with_doc_kml():
    pins = [Pin(lat=40.6, lon=-73.9)]
    kmz = build_kmz(pins)
    with zipfile.ZipFile(io.BytesIO(kmz)) as archive:
        assert archive.namelist() == ["doc.kml"]
        content = archive.read("doc.kml").decode("utf-8")
    assert content.startswith('<?xml version="1.0" encoding="UTF-8"?>')
    assert content.endswith("</Document></kml>")


def test_atr_and_other_folders_and_styles():
    pins = [
        Pin(lat=40.0, lon=-73.0, type="ATR", speed_request=False),
        Pin(lat=40.1, lon=-73.1, type="ATR", speed_request=True),
        Pin(lat=40.2, lon=-73.2, type="OTHER", other_color_key="pink"),
    ]
    kml = build_kml(pins)
    assert '<Placemark id="atr-pin-001"><name>ATR-001</name><styleUrl>#atrPinRed</styleUrl>' in kml
    assert '<Placemark id="atr-pin-002"><name>ATR-002</name><styleUrl>#atrPinGreen</styleUrl>' in kml
    assert '<Placemark id="other-pin-001"><name>OTHER-001</name><styleUrl>#otherPin-pink</styleUrl>' in kml
    assert "<Folder><name>TMC</name>" not in kml  # empty folders are omitted
    assert kml.index("<Folder><name>ATR</name>") < kml.index("<Folder><name>OTHER</name>")
    # full style block always present, even for unused types
    for style_id in ("tmcPin", "atrPinRed", "atrPinGreen", "otherPin-wht"):
        assert f'<Style id="{style_id}">' in kml


def test_every_style_hides_its_balloon():
    """Google Earth must not surface the ExtendedData as a clickable popup."""
    kml = build_kml([Pin(lat=40.0, lon=-73.0, type="OTHER", other_color_key="pink")])
    assert kml.count("<Style id=") == kml.count(
        "<BalloonStyle><displayMode>hide</displayMode></BalloonStyle>"
    )


def test_names_are_xml_escaped():
    pins = [Pin(lat=40.0, lon=-73.0, type="OTHER", label='A & B <"Main">')]
    kml = build_kml(pins)
    assert "<name>A &amp; B &lt;&quot;Main&quot;&gt;-001</name>" in kml


def test_other_custom_suffix_is_exported_and_xml_escaped():
    pins = [Pin(lat=40.0, lon=-73.0, type="OTHER", label="Site", other_suffix='A & <B>')]
    kml = build_kml(pins)
    assert "<name>Site-A &amp; &lt;B&gt;</name>" in kml


def test_name_override_drives_placemark_name_and_is_escaped():
    pins = [Pin(lat=40.0, lon=-73.0, type="TMC", name_override='A & B <"5th">',
                tmc_duration="48HR", persons=3)]
    kml = build_kml(pins)
    # The override wins over the auto "TMC-001 48HR (3 PERSON)" composition.
    assert "<name>A &amp; B &lt;&quot;5th&quot;&gt;</name>" in kml


def test_name_override_roundtrips_through_metadata():
    pins = [Pin(lat=40.0, lon=-73.0, type="TMC", name_override="TMC-005")]
    restored, _polygons, skipped = parse_kml_text(build_kml(pins))
    assert skipped == 0
    assert restored[0].name_override == "TMC-005"


def test_generated_kml_roundtrips_complete_editor_state():
    pins = [
        Pin(
            lat=40.1,
            lon=-73.1,
            orig_name="Original & first",
            type="TMC",
            label="RED",
            persons=3,
            tmc_duration="21",
        ),
        Pin(
            lat=40.2,
            lon=-73.2,
            orig_name="Original ATR",
            type="ATR",
            label="COUNT",
            atr_subtype_select="24-HR VOLUME CLASS SPEED (4 MACHINES)",
            atr_duration_custom="216-HR",
            speed_request=True,
        ),
        Pin(
            lat=40.3,
            lon=-73.3,
            orig_name="Original Other",
            type="OTHER",
            label="DWY",
            other_suffix="212-A",
            other_color_key="purple",
        ),
    ]

    restored, _polygons, skipped = parse_kml_text(build_kml(pins))

    assert skipped == 0
    assert [pin.model_dump() for pin in restored] == [pin.model_dump() for pin in pins]


def test_tmc_pin_exports_as_point_only_no_polygon():
    """The app must never auto-generate a study-area polygon for a TMC pin."""
    kml = build_kml([Pin(lat=40.6, lon=-73.9)])
    assert '<Placemark id="tmc-pin-001">' in kml
    assert "<Polygon>" not in kml
    assert "tmc-poly" not in kml
    assert "Untitled Polygon" not in kml
    assert 'id="mapPoly"' not in kml  # no polygon style when there are none


def test_uploaded_polygons_are_preserved_on_export():
    """Uploaded overlays are re-emitted verbatim; the app still adds none itself."""
    ring = [
        LatLon(lat=40.6, lon=-73.9),
        LatLon(lat=40.6, lon=-73.8),
        LatLon(lat=40.5, lon=-73.8),
        LatLon(lat=40.6, lon=-73.9),
    ]
    polygons = [MapPolygon(name="Study Area", ring=ring)]
    # Pin well clear of the ring, so the area belongs to no pin in particular.
    kml = build_kml([Pin(lat=41.6, lon=-72.9)], polygons)
    assert '<Style id="mapPoly">' in kml
    assert "<Folder><name>Polygons</name>" in kml
    # exactly the one uploaded polygon — nothing auto-generated for the pin
    assert kml.count("<Polygon>") == 1


SQUARE = [
    LatLon(lat=40.0, lon=-74.0),
    LatLon(lat=40.0, lon=-73.0),
    LatLon(lat=41.0, lon=-73.0),
    LatLon(lat=41.0, lon=-74.0),
]


def drawn(name: str = "Area 1", ring: list[LatLon] | None = None) -> MapPolygon:
    """An area as the frontend sends it on generate."""
    return MapPolygon(name=name, ring=ring or SQUARE)


def test_every_exported_area_is_named_untitled_polygon():
    """The app's own "Area N" labels are for its list, not for Google Earth."""
    kml = build_kml([Pin(lat=40.6, lon=-73.9)], [drawn("Area 1"), drawn("Area 2")])
    assert kml.count("<name>Untitled Polygon</name>") == 2
    assert "Area 1" not in kml and "Area 2" not in kml


def test_polygon_around_a_pin_is_filed_directly_under_that_pin():
    """Google Earth should list the area against the pin it was drawn around."""
    kml = build_kml([Pin(lat=40.5, lon=-73.5, type="TMC")], [drawn()])
    assert (
        '<Placemark id="tmc-pin-001"' in kml
        and kml.index('<Placemark id="tmc-pin-001"') < kml.index("<Polygon>")
    )
    # Inside the TMC folder, not the trailing catch-all one.
    assert "<Folder><name>Polygons</name>" not in kml
    assert kml.index("<Folder><name>TMC</name>") < kml.index("<Polygon>")
    assert kml.index("<Polygon>") < kml.index("</Folder>")


def test_polygon_follows_its_own_pin_when_others_are_in_the_list():
    pins = [
        Pin(lat=10.0, lon=10.0, type="TMC"),  # outside
        Pin(lat=40.5, lon=-73.5, type="TMC"),  # inside the square
        Pin(lat=20.0, lon=20.0, type="TMC"),  # outside
    ]
    kml = build_kml(pins, [drawn()])
    assert kml.index('<Placemark id="tmc-pin-002"') < kml.index("<Polygon>")
    assert kml.index("<Polygon>") < kml.index('<Placemark id="tmc-pin-003"')


def test_polygon_covering_several_pins_is_filed_under_the_first():
    pins = [Pin(lat=40.5, lon=-73.5, type="TMC"), Pin(lat=40.6, lon=-73.6, type="TMC")]
    kml = build_kml(pins, [drawn()])
    assert kml.count("<Polygon>") == 1
    assert kml.index('<Placemark id="tmc-pin-001"') < kml.index("<Polygon>")
    assert kml.index("<Polygon>") < kml.index('<Placemark id="tmc-pin-002"')


def test_a_polygon_around_an_atr_pin_is_filed_in_the_atr_folder():
    kml = build_kml([Pin(lat=40.5, lon=-73.5, type="ATR")], [drawn()])
    assert kml.index("<Folder><name>ATR</name>") < kml.index("<Polygon>")
    assert "<Folder><name>Polygons</name>" not in kml


def test_an_area_with_no_pin_inside_it_falls_back_to_the_polygons_folder():
    kml = build_kml([Pin(lat=10.0, lon=10.0)], [drawn()])
    assert kml.index("<Folder><name>Polygons</name>") < kml.index("<Polygon>")


def test_nested_and_loose_polygons_both_survive_a_round_trip():
    elsewhere = drawn(
        "Area 2",
        [LatLon(lat=10.0, lon=10.0), LatLon(lat=10.0, lon=11.0), LatLon(lat=11.0, lon=11.0)],
    )
    kml = build_kml([Pin(lat=40.5, lon=-73.5)], [drawn(), elsewhere])
    assert "<Folder><name>Polygons</name>" in kml  # the loose one still lands here
    _pins, restored, skipped = parse_kml_text(kml)
    assert skipped == 0
    # Rings survive intact; the names do not — both come back as exported.
    assert [p.name for p in restored] == ["Untitled Polygon"] * 2
    assert [(p.lat, p.lon) for p in restored[0].ring] == [(p.lat, p.lon) for p in SQUARE]


def test_uploaded_polygons_roundtrip_through_export():
    ring = [
        LatLon(lat=40.6, lon=-73.9),
        LatLon(lat=40.6, lon=-73.8),
        LatLon(lat=40.5, lon=-73.8),
        LatLon(lat=40.6, lon=-73.9),
    ]
    polygons = [MapPolygon(name="Untitled Polygon", ring=ring)]
    kml = build_kml([Pin(lat=40.6, lon=-73.9, type="ATR")], polygons)
    _pins, restored_polys, skipped = parse_kml_text(kml)
    assert skipped == 0
    assert len(restored_polys) == 1
    assert restored_polys[0].name == "Untitled Polygon"
    assert [(p.lat, p.lon) for p in restored_polys[0].ring] == [
        (p.lat, p.lon) for p in ring
    ]
