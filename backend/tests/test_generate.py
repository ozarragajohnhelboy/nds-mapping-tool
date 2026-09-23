"""Golden test: uploading somebody else's file and exporting gives it back.

`tests/data/sample_input.kmz` is a file the app did not write. Loading it and
clicking Generate with every setting left at its default must reproduce the
document that arrived — folder tree, placemark names, pushpin colors, order and
coordinates — because nothing has been classified yet. `expected_doc.kml` is
that output, with the ExtendedData and BalloonStyle the app adds stripped out.

The one departure from arrival order is the sample's cameras and paths: they
come in as cameras and paths rather than as pins (the app recognises Google
Earth's stock camera icon, and reads LineStrings), keep their "CAM" folder, and
are written after that folder's pins instead of interleaved with them. That is
the trade for showing them at all — before, the cameras came back as plain
yellow pushpins and the paths were dropped from the document entirely.

This replaces an earlier golden that asserted v3-macro parity: the macro
collapsed every re-imported placemark into one TMC folder renamed TMC-001…,
which is exactly the behavior the client-KMZ requirement asked us to drop.
Macro-compatible naming and TMC/ATR/OTHER foldering are still covered below,
for the pins an analyst actually classifies.

Floats are canonicalized to 8 decimal places before comparison because the
coordinates can differ in the last ULP (~1e-13) between V8's libm and Python's.
"""
import io
import re
import zipfile

from app.constants import (
    DEFAULT_ICON_SHAPE,
    ICON_SHAPE_PATHS,
    KML_ICON_COLORS,
    KML_PATH_COLORS,
)
from app.kml_io import parse_kml_text, parse_kmz_bytes
from app.kmz_builder import build_kml, build_kmz
from app.models import ExportPin, LatLon, MapCamera, MapIcon, MapPath, MapPolygon, Pin
from app.naming import build_names

FLOAT_RE = re.compile(r"-?\d+\.\d+")
EDITOR_METADATA_RE = re.compile(r"<ExtendedData>.*?</ExtendedData>")
HIDE_BALLOON_RE = re.compile(r"<BalloonStyle>.*?</BalloonStyle>")


def canon(text: str) -> str:
    return FLOAT_RE.sub(lambda m: f"{float(m.group()):.8f}", text)


def test_golden_untouched_upload_exports_as_the_document_it_arrived_as(
    sample_input_kmz, expected_doc_kml
):
    pins, polygons, paths, cameras, _icons, skipped = parse_kmz_bytes(sample_input_kmz)
    assert skipped == 0
    generated = build_kml(pins, polygons, cameras, paths)
    # v4 adds standard KML ExtendedData so edited pins can be re-imported, plus
    # a BalloonStyle that keeps that metadata out of the Google Earth popup.
    generated_without_metadata = HIDE_BALLOON_RE.sub(
        "", EDITOR_METADATA_RE.sub("", generated)
    )
    assert canon(generated_without_metadata) == canon(expected_doc_kml)


def test_classifying_an_uploaded_pin_restyles_it_without_renaming_it():
    """Assigning a study type must not rename somebody else's location."""
    pin = Pin(
        lat=40.6,
        lon=-73.9,
        orig_name="W 9th St",
        source_name="W 9th St",
        type="TMC",
        source_color_key="red",
        source_folder=["North Points"],
    )
    kml = build_kml([pin])
    assert '<Placemark id="tmc-pin-001"><name>W 9th St</name>' in kml
    assert "<styleUrl>#tmcPin</styleUrl>" in kml  # …but it draws as a TMC now
    # It is still the client's pin, so it stays in the client's folder.
    assert "<Folder><name>North Points</name>" in kml
    assert "<Folder><name>TMC</name>" not in kml


def test_a_kept_client_name_still_takes_the_study_settings():
    pins = [
        Pin(lat=40.0, lon=-73.0, source_name="Bon Air St", type="TMC",
            tmc_duration="6HR", persons=2),
        Pin(lat=40.1, lon=-73.1, source_name="W 9th St", type="ATR",
            atr_volume=True, atr_class=True),
        # A second counter with nothing ticked, so the ATR folder has nothing
        # the two share to say for them and the options above stay on the pin
        # they belong to (DEV-356).
        Pin(lat=40.15, lon=-73.15, source_name="Front St", type="ATR"),
        Pin(lat=40.2, lon=-73.2, source_name="Live Oak Rd", type="OTHER"),
        Pin(lat=40.3, lon=-73.3, source_name="Emma St", type="OTHER",
            other_suffix="212"),
    ]
    assert build_names(pins) == [
        "Bon Air St 6HR (2 PERSON)",
        "W 9th St Volume Class",
        "Front St",
        "Live Oak Rd",  # no automatic "-001" bolted onto a client's name
        "Emma St-212",  # …but a suffix somebody typed is still theirs
    ]


def test_typing_a_name_over_a_kept_client_name_wins():
    pin = Pin(lat=40.0, lon=-73.0, source_name="Bon Air St", type="TMC",
              name_override="TMC-001")
    assert build_names([pin]) == ["TMC-001"]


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
        Pin(lat=40.0, lon=-73.0, type="ATR", atr_color_key="red"),
        Pin(lat=40.1, lon=-73.1, type="ATR", atr_color_key="grn"),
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
    # …except purple, which nothing here wears (see the next test).
    assert "atrPinPurple" not in kml


def test_a_purple_atr_pin_is_written_in_the_purple_pushpin():
    """The third ATR color (DEV-357). Its style is written only when a pin wears
    it, so a document without one keeps the style block it has always had."""
    pins = [
        Pin(lat=40.0, lon=-73.0, type="ATR", atr_color_key="purple", atr_class=True),
        Pin(lat=40.1, lon=-73.1, type="ATR"),
    ]
    kml = build_kml(pins)
    assert (
        '<Style id="atrPinPurple"><IconStyle><scale>1.0</scale>'
        "<Icon><href>http://maps.google.com/mapfiles/kml/pushpin/purple-pushpin.png</href>"
        "</Icon></IconStyle>"
    ) in kml
    assert '<Placemark id="atr-pin-001"><name>ATR-001 Class</name><styleUrl>#atrPinPurple</styleUrl>' in kml
    # A pin nobody gave a color to is red, as every ATR pin used to be.
    assert '<Placemark id="atr-pin-002"><name>ATR-002</name><styleUrl>#atrPinRed</styleUrl>' in kml
    # The three ATR styles sit together, in the order the style block keeps.
    assert kml.index('id="atrPinRed"') < kml.index('id="atrPinGreen"') < kml.index('id="atrPinPurple"')


def test_only_an_atr_pin_brings_the_purple_style_in():
    """An OTHER pin can be purple too, but it has a style of its own — and a
    pin that is not ATR any more is not wearing its ATR color."""
    pins = [
        Pin(lat=40.0, lon=-73.0, type="OTHER", other_color_key="purple"),
        Pin(lat=40.1, lon=-73.1, type="TMC", atr_color_key="purple"),
    ]
    kml = build_kml(pins)
    assert "atrPinPurple" not in kml
    assert "<styleUrl>#otherPin-purple</styleUrl>" in kml


def test_source_pins_keep_their_name_color_and_description():
    pins = [
        Pin(
            lat=40.0,
            lon=-73.0,
            orig_name="W 9th St",
            type="SOURCE",
            source_color_key="red",
            description="Speed humps",
        ),
        # No color recognized in the uploaded file: falls back to the stock pin.
        Pin(lat=40.1, lon=-73.1, orig_name="Bon Air St", type="SOURCE"),
    ]
    kml = build_kml(pins)
    assert (
        '<Placemark id="source-pin-001"><name>W 9th St</name>'
        "<description>Speed humps</description>"
        "<styleUrl>#sourcePin-red</styleUrl>" in kml
    )
    assert '<name>Bon Air St</name><styleUrl>#sourcePin-ylw</styleUrl>' in kml
    # Only the colors in play, so classified projects keep their old style block.
    assert '<Style id="sourcePin-red">' in kml and '<Style id="sourcePin-wht">' not in kml


def test_source_pins_with_no_folder_stay_at_document_level():
    kml = build_kml([Pin(lat=40.0, lon=-73.0, orig_name="Loose", type="SOURCE")])
    assert "<Folder>" not in kml
    assert kml.index('<Placemark id="source-pin-001"') > kml.index("</Style>")


def test_uploaded_folder_nesting_is_rebuilt_level_for_level():
    pins = [
        Pin(lat=40.0, lon=-73.0, orig_name="A", type="SOURCE",
            source_folder=["Project", "North Points"]),
        Pin(lat=40.1, lon=-73.1, orig_name="B", type="SOURCE",
            source_folder=["Project", "South Points"]),
        Pin(lat=40.2, lon=-73.2, type="TMC"),
    ]
    kml = build_kml(pins)
    assert (
        "<Folder><name>Project</name><open>1</open>"
        "<Folder><name>North Points</name><open>1</open>" in kml
    )
    assert "<Folder><name>South Points</name>" in kml
    # The app's own pin is filed by type, after the uploaded tree.
    assert kml.index("<Folder><name>Project</name>") < kml.index("<Folder><name>TMC</name>")


def test_a_folder_name_with_xml_in_it_is_escaped():
    pins = [Pin(lat=40.0, lon=-73.0, type="SOURCE", source_folder=['A & <"B">'])]
    assert "<Folder><name>A &amp; &lt;&quot;B&quot;&gt;</name>" in build_kml(pins)


def test_source_pin_state_roundtrips_through_export():
    pins = [
        Pin(
            lat=40.1,
            lon=-73.1,
            orig_name="W 9th St",
            type="SOURCE",
            source_color_key="wht",
            source_folder=["North Points", "Side streets"],
            description="Speed humps present",
        )
    ]
    restored, _polygons, _paths, _cameras, _icons, skipped = parse_kml_text(build_kml(pins))
    assert skipped == 0
    assert [p.model_dump() for p in restored] == [p.model_dump() for p in pins]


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
    restored, _polygons, _paths, _cameras, _icons, skipped = parse_kml_text(build_kml(pins))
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
            atr_volume=True,
            atr_class=True,
            atr_speed=True,
            atr_large=True,
            atr_color_key="purple",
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

    restored, _polygons, _paths, _cameras, _icons, skipped = parse_kml_text(build_kml(pins))

    assert skipped == 0
    assert [pin.model_dump() for pin in restored] == [pin.model_dump() for pin in pins]


# ── Study areas ─────────────────────────────────────────────────────────
# The yellow square round a TMC pin. The v3 macro drew one for every TMC pin at
# export; the app draws it the moment a pin becomes TMC, as a polygon in the
# document linked to its pin by pin_id, and the export writes what it is
# handed. Everything here is about that link: it is the pairing, and nothing
# is generated for a pin that arrives without one.


def study_area(
    pin_id: str, lat: float, lon: float, half: float = 0.0004, name: str = "Untitled Polygon"
) -> MapPolygon:
    """The square the frontend makes for a TMC pin: four corners round the pin,
    open (the map keeps the closure implicit), carrying the pin's id."""
    ring = [
        LatLon(lat=lat + half, lon=lon + half),
        LatLon(lat=lat + half, lon=lon - half),
        LatLon(lat=lat - half, lon=lon - half),
        LatLon(lat=lat - half, lon=lon + half),
    ]
    return MapPolygon(name=name, ring=ring, pin_id=pin_id)


def test_a_tmc_pin_exports_with_exactly_one_square():
    """The file a client opens: the pin, then its study area, inside TMC."""
    pin = ExportPin(id="tmc-a", lat=40.6, lon=-73.9)
    kml = build_kml([pin], [study_area("tmc-a", 40.6, -73.9)])
    assert kml.count("<Polygon>") == 1
    assert '<Style id="mapPoly">' in kml
    assert kml.count("<name>Untitled Polygon</name>") == 1
    # Directly after its pin — the very next placemark — and inside the TMC
    # folder rather than a trailing Polygons one.
    pin_at = kml.index('<Placemark id="tmc-pin-001">')
    square_at = kml.index("<Placemark><name>Untitled Polygon</name>")
    assert pin_at < square_at
    assert kml.index("</Placemark>", pin_at) + len("</Placemark>") == square_at
    assert kml.index("<Folder><name>TMC</name>") < pin_at
    assert "<Folder><name>Polygons</name>" not in kml
    assert "<styleUrl>#mapPoly</styleUrl>" in kml
    # Closed back to its first corner, so Google Earth strokes all four sides.
    corners = ring_coords(kml)
    assert len(corners) == 5 and corners[0] == corners[-1]


def test_a_tmc_pin_without_a_square_exports_as_a_point_alone():
    """The export writes squares, it does not make them: a pin whose square
    was deleted, or one uploaded from an older export whose squares came in as
    plain polygons, is a point and nothing else."""
    kml = build_kml([Pin(lat=40.6, lon=-73.9)])
    assert '<Placemark id="tmc-pin-001">' in kml
    assert "<Polygon>" not in kml
    assert "Untitled Polygon" not in kml
    assert 'id="mapPoly"' not in kml  # no polygon style when there are none


def test_a_renamed_study_area_keeps_its_name():
    pin = ExportPin(id="tmc-a", lat=40.6, lon=-73.9)
    kml = build_kml([pin], [study_area("tmc-a", 40.6, -73.9, name="Main & Broad study area")])
    assert kml.count("<Polygon>") == 1
    assert "<name>Main & Broad study area</name>".replace("&", "&amp;") in kml
    assert "Untitled Polygon" not in kml


def test_a_study_area_follows_its_pin_by_link_not_by_geometry():
    """The square is the pin's wherever the two have ended up. Here it has
    been resized until its pin stands outside it and another pin stands
    inside — and it is still written under its own pin."""
    pins = [
        ExportPin(id="tmc-a", lat=40.6, lon=-73.9),
        ExportPin(id="tmc-b", lat=40.7, lon=-73.8),  # inside the square below
    ]
    kml = build_kml(pins, [study_area("tmc-a", 40.7, -73.8)])
    assert kml.count("<Polygon>") == 1
    assert kml.index('<Placemark id="tmc-pin-001"') < kml.index("<Polygon>")
    assert kml.index("<Polygon>") < kml.index('<Placemark id="tmc-pin-002"')


def test_a_study_area_is_written_ahead_of_an_area_drawn_round_its_pin():
    """Directly after its pin means before anything else the pin owns, even
    an area that was drawn earlier and so sits earlier in the list."""
    pin = ExportPin(id="tmc-a", lat=40.6, lon=-73.9)
    drawn_first = MapPolygon(name="Site boundary", ring=[
        LatLon(lat=40.5, lon=-74.0), LatLon(lat=40.5, lon=-73.8),
        LatLon(lat=40.7, lon=-73.8), LatLon(lat=40.7, lon=-74.0),
    ])
    kml = build_kml([pin], [drawn_first, study_area("tmc-a", 40.6, -73.9)])
    assert kml.count("<Polygon>") == 2
    assert kml.index("<name>Untitled Polygon</name>") < kml.index("<name>Site boundary</name>")
    assert "<Folder><name>Polygons</name>" not in kml


def test_a_study_area_whose_pin_is_not_exported_pairs_with_nothing():
    """Linked, not guessed: exporting a folder that holds the square but not
    its pin writes the square in the trailing Polygons folder, not under the
    unrelated pin that happens to stand inside it."""
    bystander = ExportPin(id="tmc-b", lat=40.6, lon=-73.9)
    kml = build_kml([bystander], [study_area("tmc-a", 40.6, -73.9)])
    assert kml.count("<Polygon>") == 1
    assert kml.index("<Folder><name>Polygons</name>") < kml.index("<Polygon>")


def test_a_study_area_survives_a_round_trip_as_a_plain_polygon():
    """An older export's squares come back as polygons the app draws and keeps
    — not as squares linked to anything, which is why opening one never makes
    a second square for the pin."""
    pin = ExportPin(id="tmc-a", lat=40.6, lon=-73.9)
    kml = build_kml([pin], [study_area("tmc-a", 40.6, -73.9)])
    _pins, restored, _paths, _cameras, _icons, skipped = parse_kml_text(kml)
    assert skipped == 0
    assert len(restored) == 1
    assert restored[0].name == "Untitled Polygon"
    assert restored[0].pin_id == ""


def test_uploaded_polygons_are_preserved_on_export():
    """Uploaded overlays are re-emitted verbatim; the export adds none itself."""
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


def ring_coords(kml: str) -> list[str]:
    """The first exported boundary's coordinates, one string per corner."""
    match = re.search(r"<LinearRing><coordinates>(.*?)</coordinates>", kml)
    assert match is not None
    return match.group(1).split(" ")


def test_a_drawn_area_closes_back_to_its_first_corner():
    """The exported area that came out with one side missing.

    google.maps.Polygon holds a boundary as its distinct corners and closes it
    implicitly, so an area drawn on the map arrives here with no repeat of the
    first one. A KML <LinearRing> has no such convention — Google Earth strokes
    the coordinates it is handed and stops — so the export writes the closing
    corner itself, or the shape opens up along that last side.
    """
    corners = ring_coords(build_kml([Pin(lat=41.6, lon=-72.9)], [drawn()]))
    assert len(corners) == len(SQUARE) + 1
    assert corners[0] == corners[-1] == "-74,40,0"


def test_a_ring_that_already_closes_is_not_closed_again():
    """An uploaded boundary arrives closed; repeating it again is a stray corner."""
    closed = drawn(ring=[*SQUARE, SQUARE[0]])
    corners = ring_coords(build_kml([Pin(lat=41.6, lon=-72.9)], [closed]))
    assert len(corners) == len(SQUARE) + 1
    assert corners[0] == corners[-1] == "-74,40,0"


def test_an_area_exports_under_its_own_name_and_an_unnamed_one_as_untitled_polygon():
    """What the Places panel calls an area is what Google Earth calls it: the
    name it was given, or Earth's own default for one nobody has named."""
    kml = build_kml(
        [Pin(lat=40.6, lon=-73.9)],
        [drawn("Site A boundary"), drawn(""), drawn("   ")],
    )
    assert "<name>Site A boundary</name>" in kml
    assert kml.count("<name>Untitled Polygon</name>") == 2


def test_a_path_exports_under_its_own_name_too():
    kml = build_kml(
        [],
        paths=[
            MapPath(name="Kerb line", points=[LatLon(lat=40, lon=-74), LatLon(lat=40.1, lon=-74)]),
            MapPath(name="", points=[LatLon(lat=40, lon=-74), LatLon(lat=40.1, lon=-74)]),
        ],
    )
    assert "<name>Kerb line</name>" in kml
    assert kml.count("<name>Untitled Path</name>") == 1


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
    _pins, restored, _paths, _cameras, _icons, skipped = parse_kml_text(kml)
    assert skipped == 0
    # Rings survive intact, plus the closing corner the export writes to make
    # Google Earth draw the last side — and so do the names, now that the file
    # calls an area what the panel calls it.
    assert [p.name for p in restored] == ["Area 1", "Area 2"]
    assert [(p.lat, p.lon) for p in restored[0].ring] == [
        (p.lat, p.lon) for p in [*SQUARE, SQUARE[0]]
    ]


# ── Paths ───────────────────────────────────────────────────────────────
# Google Earth's "Add Path": an open line, which is a LineString and never a
# ring. Everything here is about it staying open and staying visible.


def line(*points: tuple[float, float], color: str = "grn") -> MapPath:
    return MapPath(
        name="Path 1", points=[LatLon(lat=la, lon=lo) for la, lo in points], color=color
    )


def test_paths_export_as_an_open_linestring():
    kml = build_kml([Pin(lat=40.5, lon=-73.5)], None, None, [line((40.5, -73.5), (40.6, -73.4))])
    assert "<LineString><tessellate>1</tessellate>" in kml
    assert "<coordinates>-73.5,40.5,0 -73.4,40.6,0</coordinates>" in kml
    # Never closed back to the start — that would be a ring, not a path.
    assert "<LinearRing>" not in kml
    # Under the name the panel gives it.
    assert "<name>Path 1</name>" in kml


def test_a_path_left_alone_draws_green_the_way_it_always_has():
    kml = build_kml([], None, None, [line((40.5, -73.5), (40.6, -73.4))])
    assert '<Style id="mapPath-grn">' in kml
    # AABBGGRR, so this is opaque pure green — not the yellow the areas carry.
    assert "<LineStyle><color>ff00ff00</color><width>3</width></LineStyle>" in kml
    assert "<styleUrl>#mapPath-grn</styleUrl>" in kml


def test_a_path_drawn_in_another_color_carries_a_style_of_its_own():
    kml = build_kml([], None, None, [line((40.5, -73.5), (40.6, -73.4), color="purple")])
    assert '<Style id="mapPath-purple">' in kml
    # The palette's own purple, which has no saturated form to write instead.
    assert "<LineStyle><color>ffad448e</color><width>3</width></LineStyle>" in kml
    assert "<styleUrl>#mapPath-purple</styleUrl>" in kml
    # A color nothing was drawn in is not written at all.
    assert "mapPath-grn" not in kml


def test_every_color_drawn_with_gets_its_own_style_and_nothing_else_does():
    kml = build_kml(
        [],
        None,
        None,
        [
            line((40.5, -73.5), (40.6, -73.4)),
            line((41.0, -74.0), (41.1, -74.1), color="ylw"),
            line((42.0, -75.0), (42.1, -75.1), color="ylw"),
        ],
    )
    assert '<Style id="mapPath-grn">' in kml and '<Style id="mapPath-ylw">' in kml
    assert kml.count('<Style id="mapPath-ylw">') == 1  # two lines, one style
    assert kml.count("<styleUrl>#mapPath-grn</styleUrl>") == 1
    assert kml.count("<styleUrl>#mapPath-ylw</styleUrl>") == 2
    assert "mapPath-red" not in kml


def test_a_project_with_no_paths_carries_no_path_style():
    kml = build_kml([Pin(lat=40.5, lon=-73.5)])
    assert "mapPath" not in kml


def test_paths_survive_a_round_trip_with_their_points_in_order():
    drawn = line((40.5, -73.5), (40.55, -73.45), (40.6, -73.4))
    kml = build_kml([Pin(lat=40.5, lon=-73.5)], None, None, [drawn])
    pins, polygons, restored, _cameras, _icons, skipped = parse_kml_text(kml)
    assert skipped == 0
    # A line is not a pin and not an area — the two mistakes worth guarding.
    assert len(pins) == 1
    assert polygons == []
    assert [(p.lat, p.lon) for p in restored[0].points] == [
        (40.5, -73.5),
        (40.55, -73.45),
        (40.6, -73.4),
    ]


def test_every_path_color_comes_back_out_of_a_round_trip_as_itself():
    drawn = [
        line((40.0 + i / 10, -73.5), (40.1 + i / 10, -73.4), color=color)
        for i, color in enumerate(KML_PATH_COLORS)
    ]
    kml = build_kml([], None, None, drawn)
    _pins, _polygons, restored, _cameras, _icons, _skipped = parse_kml_text(kml)
    assert [path.color for path in restored] == list(KML_PATH_COLORS)


def test_an_uploaded_path_goes_back_into_the_folder_it_came_from():
    uploaded = MapPath(
        name="Untitled Path",
        points=[LatLon(lat=40.5, lon=-73.5), LatLon(lat=40.6, lon=-73.4)],
        source_folder=["CAM"],
    )
    kml = build_kml([], None, None, [uploaded, line((41.0, -74.0), (41.1, -74.1))])
    assert kml.index("<Folder><name>CAM</name>") < kml.index("<Folder><name>Paths</name>")
    # The client's is inside their folder; ours is in the trailing one.
    assert kml.split("<Folder><name>Paths</name>")[1].count("<LineString>") == 1


def test_a_two_point_line_is_a_path_but_a_one_point_one_is_not():
    body_ok = "<Placemark><LineString><coordinates>-73.5,40.5,0 -73.4,40.6,0</coordinates></LineString></Placemark>"
    body_short = "<Placemark><LineString><coordinates>-73.5,40.5,0</coordinates></LineString></Placemark>"
    template = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<kml xmlns="http://www.opengis.net/kml/2.2"><Document>{body}</Document></kml>'
    )
    _pins, _polys, ok, _cams, _icons, _skipped = parse_kml_text(template.format(body=body_ok))
    _pins, _polys, short, _cams, _icons, _skipped = parse_kml_text(template.format(body=body_short))
    assert len(ok) == 1
    assert short == []


def test_a_polygons_boundary_is_never_read_as_a_path():
    """A ring is a LinearRing, not a LineString — they must not cross over."""
    body = (
        "<Placemark><name>Untitled Polygon</name><Polygon><outerBoundaryIs><LinearRing>"
        "<coordinates>-73.9,40.6,0 -73.8,40.6,0 -73.8,40.5,0 -73.9,40.6,0</coordinates>"
        "</LinearRing></outerBoundaryIs></Polygon></Placemark>"
    )
    kml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        f'<kml xmlns="http://www.opengis.net/kml/2.2"><Document>{body}</Document></kml>'
    )
    _pins, polygons, paths, _cameras, _icons, _skipped = parse_kml_text(kml)
    assert len(polygons) == 1
    assert paths == []


# ── Cameras ─────────────────────────────────────────────────────────────
# A camera has to survive two journeys: into Google Earth Pro, where it is only
# visible if the stock movie-camera icon is what the placemark points at, and
# back into the app, where it must come home as a camera rather than as one more
# of somebody's unclassified pins.


def camera(name: str = "Camera 1", lat: float = 40.5, lon: float = -73.5) -> MapCamera:
    return MapCamera(name=name, lat=lat, lon=lon)


def test_cameras_export_with_google_earths_stock_camera_icon():
    kml = build_kml([Pin(lat=40.5, lon=-73.5)], None, [camera()])
    assert "<href>http://maps.google.com/mapfiles/kml/shapes/movies.png</href>" in kml
    assert '<Style id="cameraMarker">' in kml
    assert "<styleUrl>#cameraMarker</styleUrl>" in kml
    # Scale and anchor as Google Earth Pro writes them for this icon, so a
    # camera we place stands where one placed there does.
    assert "<scale>1.2</scale>" in kml
    assert '<hotSpot x="0.5" y="0" xunits="fraction" yunits="fraction"/>' in kml


def test_a_project_with_no_cameras_carries_no_camera_style():
    """The style block is unchanged for the projects that have never used one."""
    kml = build_kml([Pin(lat=40.5, lon=-73.5)])
    assert "cameraMarker" not in kml
    assert "movies.png" not in kml


def test_cameras_placed_in_the_app_are_gathered_in_their_own_folder():
    kml = build_kml([Pin(lat=40.5, lon=-73.5, type="TMC")], None, [camera(), camera("Camera 2")])
    assert kml.index("<Folder><name>TMC</name>") < kml.index("<Folder><name>Cameras</name>")
    assert kml.count('<name>Camera 1</name>') == 1
    assert '<Placemark id="camera-001"' in kml
    assert '<Placemark id="camera-002"' in kml


def test_cameras_survive_a_round_trip_as_cameras_not_pins():
    cameras = [camera("Camera 1", 40.5, -73.5), camera("SE corner cam", 41.0, -74.0)]
    kml = build_kml([Pin(lat=40.6, lon=-73.6, type="ATR")], None, cameras)
    pins, _polygons, _paths, restored, _icons, skipped = parse_kml_text(kml)
    assert skipped == 0
    # The camera is not one of the pins — the point of it being its own thing.
    assert len(pins) == 1
    assert [(c.name, c.lat, c.lon) for c in restored] == [
        ("Camera 1", 40.5, -73.5),
        ("SE corner cam", 41.0, -74.0),
    ]


def test_a_camera_placed_in_google_earth_pro_comes_in_as_a_camera():
    """Clients mark cameras by hand with the same stock icon.

    Picking the movie camera out of Google Earth's own Icon picker is the user
    saying what that point is, so it arrives here as a camera — visible as one
    on the map, and re-exported still wearing the icon rather than downgraded
    to a plain pushpin. It keeps the folder it came in, through a StyleMap,
    which is how Google Earth actually references its styles.
    """
    kml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<kml xmlns="http://www.opengis.net/kml/2.2"><Document>'
        '<Style id="sn_movies"><IconStyle><Icon>'
        "<href>http://maps.google.com/mapfiles/kml/shapes/movies.png</href>"
        "</Icon></IconStyle></Style>"
        '<StyleMap id="msn_movies"><Pair><key>normal</key>'
        "<styleUrl>#sn_movies</styleUrl></Pair></StyleMap>"
        "<Folder><name>CAM</name>"
        "<Placemark><name>CAM-001</name><styleUrl>#msn_movies</styleUrl>"
        "<Point><coordinates>-73.5,40.5,0</coordinates></Point></Placemark>"
        "</Folder></Document></kml>"
    )
    pins, _polygons, _paths, cameras, _icons, skipped = parse_kml_text(kml)
    assert skipped == 0
    assert pins == []
    assert [(c.name, c.source_folder) for c in cameras] == [("CAM-001", ["CAM"])]


def test_an_uploaded_camera_goes_back_into_the_folder_it_came_from():
    uploaded = MapCamera(name="CAM-001", lat=40.5, lon=-73.5, source_folder=["CAM"])
    kml = build_kml([Pin(lat=40.6, lon=-73.6, type="TMC")], None, [uploaded, camera()])
    # The client's folder is rebuilt around their camera; ours has nowhere to go
    # back to and lands in the trailing folder instead.
    assert kml.index("<Folder><name>CAM</name>") < kml.index("<name>CAM-001</name>")
    assert kml.index("<Folder><name>Cameras</name>") < kml.index("<name>Camera 1</name>")
    assert "<name>CAM-001</name>" not in kml.split("<Folder><name>Cameras</name>")[1]


def test_an_uploaded_camera_keeps_its_folder_through_a_full_round_trip():
    uploaded = MapCamera(name="CAM-001", lat=40.5, lon=-73.5, source_folder=["CAM"])
    _pins, _polygons, _paths, restored, _icons, skipped = parse_kml_text(build_kml([], None, [uploaded]))
    assert skipped == 0
    assert [(c.name, c.source_folder) for c in restored] == [("CAM-001", ["CAM"])]


def test_cameras_reach_the_kmz_as_well_as_the_kml():
    data = build_kmz([Pin(lat=40.5, lon=-73.5)], None, [camera()])
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        doc = archive.read("doc.kml").decode("utf-8")
    assert "movies.png" in doc
    assert "<name>Camera 1</name>" in doc


# ── Arrangement ─────────────────────────────────────────────────────────
# Everything the app places for one location is written as one run of
# placemarks under the pin it belongs to, rather than gathered into folders of
# its own that a reader has to match up by eye:
#
#     ATR
#       ATR-001
#       CAM-001
#       Untitled Path
#
# A camera goes to the pin whose number it carries; a path to the camera it was
# drawn nearest to.

TREE_RE = re.compile(r"<(?:Folder|Placemark)[^>]*><name>([^<]*)</name>")


def tree(kml: str) -> list[str]:
    """Every folder and placemark name in the document, in order — the tree
    Google Earth draws in its Places panel."""
    return TREE_RE.findall(kml)


def test_a_camera_and_the_path_beside_it_are_filed_under_their_pin():
    pins = [Pin(lat=40.6, lon=-73.9, type="ATR")]
    cameras = [MapCamera(name="CAM-001", lat=40.6001, lon=-73.9001)]
    paths = [line((40.6002, -73.9002), (40.6003, -73.9003))]
    assert tree(build_kml(pins, None, cameras, paths)) == [
        "ATR",
        "ATR-001",
        "CAM-001",
        "Path 1",
    ]


def test_a_camera_goes_to_the_pin_it_is_numbered_for_not_the_one_it_sits_by():
    """The number is the link, so a camera placed off to one side still files
    against the location it was placed for."""
    pins = [
        Pin(lat=40.60, lon=-73.90, type="ATR"),
        Pin(lat=40.61, lon=-73.91, type="ATR"),
    ]
    cameras = [MapCamera(name="CAM-001", lat=40.6101, lon=-73.9101)]
    assert tree(build_kml(pins, None, cameras)) == ["ATR", "ATR-001", "CAM-001", "ATR-002"]


def test_the_nearer_pin_claims_a_number_two_studies_share():
    """A TMC-001 and an ATR-001 both answer to 001; the camera was placed at one
    of them, and that is the one it belongs to."""
    pins = [Pin(lat=40.60, lon=-73.90, type="TMC"), Pin(lat=41.00, lon=-74.00, type="ATR")]
    cameras = [MapCamera(name="CAM-001", lat=40.9999, lon=-73.9999)]
    assert tree(build_kml(pins, None, cameras)) == [
        "TMC",
        "TMC-001",
        "ATR",
        "ATR-001",
        "CAM-001",
    ]


def test_a_path_follows_the_camera_it_was_drawn_nearest_to():
    pins = [Pin(lat=40.60, lon=-73.90, type="ATR"), Pin(lat=41.00, lon=-74.00, type="ATR")]
    cameras = [
        MapCamera(name="CAM-001", lat=40.6001, lon=-73.9001),
        MapCamera(name="CAM-002", lat=41.0001, lon=-74.0001),
    ]
    paths = [line((41.0002, -74.0002), (41.0003, -74.0003))]
    assert tree(build_kml(pins, None, cameras, paths)) == [
        "ATR",
        "ATR-001",
        "CAM-001",
        "ATR-002",
        "CAM-002",
        "Path 1",
    ]


def test_a_camera_whose_number_matches_no_pin_falls_back_to_its_own_folder():
    pins = [Pin(lat=40.6, lon=-73.9, type="ATR")]
    cameras = [MapCamera(name="CAM-007", lat=40.6, lon=-73.9)]
    assert tree(build_kml(pins, None, cameras)) == ["ATR", "ATR-001", "Cameras", "CAM-007"]


def test_a_path_drawn_where_there_is_no_camera_falls_back_to_the_paths_folder():
    pins = [Pin(lat=40.6, lon=-73.9, type="ATR")]
    paths = [line((40.6002, -73.9002), (40.6003, -73.9003))]
    assert tree(build_kml(pins, None, None, paths)) == [
        "ATR",
        "ATR-001",
        "Paths",
        "Path 1",
    ]


def test_the_arrangement_never_moves_a_camera_a_client_filed_themselves():
    """Their folder outranks our arrangement — the same promise their pins get."""
    pins = [Pin(lat=40.6, lon=-73.9, type="ATR")]
    uploaded = MapCamera(name="CAM-001", lat=40.6, lon=-73.9, source_folder=["CAM"])
    assert tree(build_kml(pins, None, [uploaded])) == ["CAM", "CAM-001", "ATR", "ATR-001"]


def test_a_route_is_left_whole_by_the_arrangement():
    """A route is generated as a unit and stays one: its line is not pulled onto
    a camera, and its endpoints claim no camera of their own."""
    folder = ["Routes", "Route 001"]
    pins = [
        Pin(
            lat=40.6,
            lon=-73.9,
            orig_name="Main St-001",
            source_name="Main St-001",
            type="SOURCE",
            source_folder=folder,
        )
    ]
    route = MapPath(
        name="Route 001",
        points=[LatLon(lat=40.6, lon=-73.9), LatLon(lat=40.61, lon=-73.91)],
        source_folder=folder,
    )
    cameras = [MapCamera(name="CAM-001", lat=40.6001, lon=-73.9001)]
    assert tree(build_kml(pins, None, cameras, [route])) == [
        "Routes",
        "Route 001",
        "Main St-001",
        "Route 001",
        "Cameras",
        "CAM-001",
    ]


def test_uploaded_polygons_roundtrip_through_export():
    ring = [
        LatLon(lat=40.6, lon=-73.9),
        LatLon(lat=40.6, lon=-73.8),
        LatLon(lat=40.5, lon=-73.8),
        LatLon(lat=40.6, lon=-73.9),
    ]
    polygons = [MapPolygon(name="Untitled Polygon", ring=ring)]
    kml = build_kml([Pin(lat=40.6, lon=-73.9, type="ATR")], polygons)
    _pins, restored_polys, _paths, _cameras, _icons, skipped = parse_kml_text(kml)
    assert skipped == 0
    assert len(restored_polys) == 1
    assert restored_polys[0].name == "Untitled Polygon"
    assert [(p.lat, p.lon) for p in restored_polys[0].ring] == [
        (p.lat, p.lon) for p in ring
    ]


# ── Icon markers ────────────────────────────────────────────────────────────
# A placed icon is a Google Earth stock shape plus a color out of the app's
# palette. Everything below is about the two arriving in the file together:
# Google Earth multiplies the color into the artwork, so a shape written without
# its tint is a different picture rather than a slightly-off one.


def icon(shape="marker-dot", color="red", name="Icon 1", lat=40.5, lon=-73.5, folder=None):
    return MapIcon(
        name=name,
        lat=lat,
        lon=lon,
        shape=shape,
        color=color,
        source_folder=folder or [],
    )


def test_icons_export_with_google_earths_own_artwork_and_the_color_picked():
    kml = build_kml([Pin(lat=40.5, lon=-73.5)], None, None, None, [icon("car", "blue")])
    assert "<href>http://maps.google.com/mapfiles/kml/shapes/cabs.png</href>" in kml
    assert '<Style id="mapIcon-car-blue">' in kml
    assert "<styleUrl>#mapIcon-car-blue</styleUrl>" in kml
    # The tint, in the same saturated form a path of that color is drawn in.
    assert f"<color>{KML_ICON_COLORS['blue']}</color>" in kml
    # Sized and anchored as the camera is, so the two stand alike in Earth.
    assert '<hotSpot x="0.5" y="0" xunits="fraction" yunits="fraction"/>' in kml


def test_a_project_with_no_icons_carries_no_icon_style():
    """The style block is unchanged for the projects that have never used one."""
    kml = build_kml([Pin(lat=40.5, lon=-73.5)])
    assert "mapIcon-" not in kml


def test_one_style_per_shape_and_color_pair_however_many_wear_it():
    icons = [
        icon("car", "blue", "Icon 1"),
        icon("car", "blue", "Icon 2"),
        icon("car", "red", "Icon 3"),
        icon("man", "blue", "Icon 4"),
    ]
    kml = build_kml([], None, None, None, icons)
    assert kml.count('<Style id="mapIcon-car-blue">') == 1
    assert kml.count('<Style id="mapIcon-car-red">') == 1
    assert kml.count('<Style id="mapIcon-man-blue">') == 1
    assert kml.count("<styleUrl>#mapIcon-car-blue</styleUrl>") == 2


def test_icons_placed_in_the_app_are_gathered_in_their_own_folder():
    kml = build_kml(
        [Pin(lat=40.5, lon=-73.5, type="TMC")],
        None,
        None,
        None,
        [icon(name="Icon 1"), icon("man", "grn", "Person 1")],
    )
    assert kml.index("<Folder><name>TMC</name>") < kml.index("<Folder><name>Icons</name>")
    assert '<Placemark id="icon-001"' in kml
    assert '<Placemark id="icon-002"' in kml


def test_an_uploaded_icon_goes_back_into_the_folder_it_came_from():
    """The promise a client's pins get, extended to the icons beside them."""
    kml = build_kml([], None, None, None, [icon(folder=["Site notes"])])
    assert "<Folder><name>Site notes</name>" in kml
    assert "<Folder><name>Icons</name>" not in kml


def test_icon_names_are_xml_escaped():
    kml = build_kml([], None, None, None, [icon(name='Gate <"A" & B>')])
    assert "<name>Gate &lt;&quot;A&quot; &amp; B&gt;</name>" in kml


def test_an_icon_survives_a_round_trip_as_the_icon_it_was():
    placed = [icon("car", "blue", "Blue car", 40.5, -73.5), icon("man", "ylw", "Flagger")]
    kml = build_kml([Pin(lat=40.6, lon=-73.6, type="ATR")], None, None, None, placed)
    pins, _polygons, _paths, _cameras, restored, skipped = parse_kml_text(kml)
    assert skipped == 0
    assert len(pins) == 1  # the ATR pin, and nothing of the icons
    assert [(i.name, i.shape, i.color) for i in restored] == [
        ("Blue car", "car", "blue"),
        ("Flagger", "man", "ylw"),
    ]
    assert (restored[0].lat, restored[0].lon) == (40.5, -73.5)


def test_every_shape_in_the_catalogue_comes_back_out_of_a_round_trip_as_itself():
    """No entry in the catalogue is a picture the parser cannot name again."""
    placed = [icon(shape, name=shape) for shape in ICON_SHAPE_PATHS]
    _pins, _polygons, _paths, _cameras, restored, _skipped = parse_kml_text(
        build_kml([], None, None, None, placed)
    )
    assert [i.shape for i in restored] == list(ICON_SHAPE_PATHS)


def test_every_color_in_the_palette_comes_back_out_of_a_round_trip_as_itself():
    placed = [icon(color=color, name=color) for color in KML_ICON_COLORS]
    _pins, _polygons, _paths, _cameras, restored, _skipped = parse_kml_text(
        build_kml([], None, None, None, placed)
    )
    assert [i.color for i in restored] == list(KML_ICON_COLORS)


def test_a_shape_that_is_not_in_the_catalogue_never_reaches_the_file():
    """The style id is built from the shape key, so it has to be one of ours."""
    made_up = MapIcon(lat=40.5, lon=-73.5, name="Odd", shape='x"><script>', color="red")
    assert made_up.shape == DEFAULT_ICON_SHAPE
    kml = build_kml([], None, None, None, [made_up])
    assert "script" not in kml


def test_an_icon_does_not_unlock_the_pin_folders():
    """A map of nothing but icons is a file of nothing but icons."""
    kml = build_kml([], None, None, None, [icon()])
    for folder in ("TMC", "ATR", "OTHER"):
        assert f"<Folder><name>{folder}</name>" not in kml
    assert "<Folder><name>Icons</name>" in kml


# ── Study folder names (DEV-356) ────────────────────────────────────────────
# The three folders the app files its own pins into are named by the analyst,
# and the ATR folder is named by the app until they do — see
# naming.study_folder_name. The names arrive on the request because they are
# worked out over the whole document while only part of it may be written.


def test_the_analysts_name_for_a_study_folder_is_what_the_file_says():
    pins = [
        Pin(lat=40.0, lon=-73.0, type="TMC"),
        Pin(lat=40.1, lon=-73.1, type="ATR"),
        Pin(lat=40.2, lon=-73.2, type="OTHER"),
    ]
    kml = build_kml(
        pins,
        study_folders={
            "TMC": "Turning counts",
            "ATR": "ATR (48 Hr Volume Class Speed)",
            "OTHER": "Everything else",
        },
    )
    assert "<Folder><name>Turning counts</name>" in kml
    assert "<Folder><name>ATR (48 Hr Volume Class Speed)</name>" in kml
    assert "<Folder><name>Everything else</name>" in kml
    # And the folder it replaced is not in the file twice over.
    assert "<Folder><name>ATR</name>" not in kml


def test_a_renamed_study_folder_keeps_its_place_in_the_document():
    """TMC → ATR → OTHER is the order whatever the three are called — the name
    is a label, and the arrangement goes by the study type."""
    pins = [
        Pin(lat=40.2, lon=-73.2, type="OTHER"),
        Pin(lat=40.1, lon=-73.1, type="ATR"),
        Pin(lat=40.0, lon=-73.0, type="TMC"),
    ]
    kml = build_kml(pins, study_folders={"TMC": "Zed", "ATR": "Alpha", "OTHER": "Mid"})
    assert kml.index("<Folder><name>Zed</name>") < kml.index("<Folder><name>Alpha</name>")
    assert kml.index("<Folder><name>Alpha</name>") < kml.index("<Folder><name>Mid</name>")


def test_a_study_folder_name_is_xml_escaped():
    pins = [Pin(lat=40.0, lon=-73.0, type="ATR")]
    kml = build_kml(pins, study_folders={"ATR": 'A & <"B">'})
    assert "<Folder><name>A &amp; &lt;&quot;B&quot;&gt;</name>" in kml


def test_a_client_folder_of_the_same_name_is_left_as_the_client_named_it():
    """Their file's own "ATR" folder is theirs. The two are one folder, and it
    reads as the client wrote it rather than taking the analyst's label."""
    pins = [
        Pin(lat=40.0, lon=-73.0, type="SOURCE", source_name="North Rd", source_folder=["ATR"]),
        Pin(lat=40.1, lon=-73.1, type="ATR"),
    ]
    kml = build_kml(pins, study_folders={"ATR": "Tube counts"})
    assert "<Folder><name>ATR</name>" in kml
    assert "<Folder><name>Tube counts</name>" not in kml


def test_a_nested_client_folder_named_for_a_study_type_is_theirs_too():
    pins = [
        Pin(
            lat=40.0,
            lon=-73.0,
            type="SOURCE",
            source_name="North Rd",
            source_folder=["ATR", "North"],
        ),
    ]
    kml = build_kml(pins, study_folders={"ATR": "Tube counts"})
    assert "<Folder><name>ATR</name><open>1</open><Folder><name>North</name>" in kml
    assert "Tube counts" not in kml


def test_a_caller_that_sends_no_names_gets_the_ones_the_app_keeps_up_to_date():
    """Otherwise the words the pins leave out would be lost altogether: the
    folder has to say what build_names stopped the pins from saying."""
    pins = [
        Pin(lat=40.0, lon=-73.0, type="ATR", atr_volume=True, atr_class=True),
        Pin(lat=40.1, lon=-73.1, type="ATR", atr_volume=True, atr_class=True, atr_speed=True),
    ]
    kml = build_kml(pins)
    assert "<Folder><name>ATR (Volume Class)</name>" in kml
    assert "<name>ATR-001</name>" in kml
    assert "<name>ATR-002 Speed</name>" in kml


# ── DWY pins and their teal areas (DEV-358) ─────────────────────────────────
# A driveway count: a teal pin with a name and nothing else, filed in a DWY
# folder after ATR and before OTHER, and an area made under it written teal —
# border and translucent fill, as wide and as translucent as any other area.

DWY_PUSHPIN = (
    '<Style id="dwyPin"><IconStyle><color>ff808000</color><scale>1.0</scale>'
    "<Icon><href>http://maps.google.com/mapfiles/kml/pushpin/wht-pushpin.png</href>"
    "</Icon></IconStyle>"
)
TEAL_AREA = (
    '<Style id="mapPoly-teal"><LineStyle><color>ff808000</color><width>3</width>'
    "</LineStyle><PolyStyle><color>4d808000</color></PolyStyle>"
)
YELLOW_AREA = (
    '<Style id="mapPoly"><LineStyle><color>ff00ffff</color><width>3</width>'
    "</LineStyle><PolyStyle><color>4d00ffff</color></PolyStyle>"
)


def test_dwy_pins_are_filed_after_atr_and_before_other():
    pins = [
        Pin(lat=40.3, lon=-73.3, type="OTHER"),
        Pin(lat=40.2, lon=-73.2, type="DWY"),
        Pin(lat=40.1, lon=-73.1, type="ATR"),
        Pin(lat=40.0, lon=-73.0, type="TMC"),
    ]
    kml = build_kml(pins)
    folders = [kml.index(f"<Folder><name>{kind}</name>") for kind in ("TMC", "ATR", "DWY", "OTHER")]
    assert folders == sorted(folders)
    dwy_folder = kml.index("<Folder><name>DWY</name>")
    assert dwy_folder < kml.index('<Placemark id="dwy-pin-001">') < kml.index(
        "<Folder><name>OTHER</name>"
    )


def test_a_dwy_pin_wears_the_white_pushpin_with_teal_multiplied_in():
    """Google Earth has no teal pushpin; its own color picker makes one exactly
    this way, which is also what the app bakes for its map."""
    kml = build_kml([Pin(lat=40.0, lon=-73.0, type="DWY")])
    assert DWY_PUSHPIN in kml
    assert (
        '<Placemark id="dwy-pin-001"><name>DWY-001</name><styleUrl>#dwyPin</styleUrl>'
    ) in kml
    # Beside the ATR styles and ahead of the OTHER ones, the dropdown's order.
    assert kml.index('id="atrPinGreen"') < kml.index('id="dwyPin"') < kml.index('id="otherPin-ylw"')


def test_only_a_dwy_pin_brings_the_teal_pushpin_in():
    """A document without one keeps exactly the style block it always had —
    and no other pin's style gains a color of its own."""
    kml = build_kml([Pin(lat=40.0, lon=-73.0, type="TMC"), Pin(lat=40.1, lon=-73.1, type="OTHER")])
    assert "dwyPin" not in kml
    assert "<color>" not in kml


def test_dwy_pins_number_a_run_of_their_own_in_the_file():
    pins = [
        Pin(lat=40.0, lon=-73.0, type="DWY"),
        Pin(lat=40.1, lon=-73.1, type="TMC"),
        Pin(lat=40.2, lon=-73.2, type="DWY", tmc_duration="6HR", atr_volume=True),
    ]
    kml = build_kml(pins)
    assert '<Placemark id="dwy-pin-001"><name>DWY-001</name>' in kml
    assert '<Placemark id="tmc-pin-001"><name>TMC-001</name>' in kml
    # Nothing a pin carried before it became DWY reaches its name.
    assert '<Placemark id="dwy-pin-002"><name>DWY-002</name>' in kml


def test_a_renamed_dwy_pin_exports_under_its_new_name():
    pin = Pin(lat=40.0, lon=-73.0, type="DWY", name_override="Mall entrance & exit")
    kml = build_kml([pin])
    assert '<Placemark id="dwy-pin-001"><name>Mall entrance &amp; exit</name>' in kml


def test_an_area_made_under_a_dwy_pin_is_written_teal_directly_after_it():
    pin = ExportPin(id="dwy-a", lat=40.5, lon=-73.5, type="DWY")
    area = MapPolygon(name="Driveway", ring=SQUARE, color="teal")
    kml = build_kml([pin], [area])
    assert TEAL_AREA in kml
    # No yellow area here, so no yellow style either.
    assert 'id="mapPoly"' not in kml
    pin_at = kml.index('<Placemark id="dwy-pin-001">')
    area_at = kml.index("<Placemark><name>Driveway</name>")
    assert kml.index("</Placemark>", pin_at) + len("</Placemark>") == area_at
    assert "<styleUrl>#mapPoly-teal</styleUrl><Polygon>" in kml
    # Inside the DWY folder, not the trailing catch-all one.
    assert kml.index("<Folder><name>DWY</name>") < pin_at
    assert "<Folder><name>Polygons</name>" not in kml


def test_a_dwy_pins_own_square_follows_it_by_link_as_a_tmc_pins_does():
    """The square the app makes when a pin becomes DWY is linked to it like a
    TMC pin's: written directly after its own pin, in teal, even resized until
    it no longer covers the pin and covers another one instead."""
    pins = [
        ExportPin(id="tmc-a", lat=40.7, lon=-73.8),  # inside the square below
        ExportPin(id="dwy-a", lat=40.6, lon=-73.9, type="DWY"),
    ]
    square = study_area("dwy-a", 40.7, -73.8)
    square.color = "teal"
    kml = build_kml(pins, [square])
    assert kml.count("<Polygon>") == 1
    pin_at = kml.index('<Placemark id="dwy-pin-001">')
    square_at = kml.index("<Placemark><name>Untitled Polygon</name>")
    assert kml.index("</Placemark>", pin_at) + len("</Placemark>") == square_at
    assert kml.index("<Folder><name>DWY</name>") < pin_at
    assert "<styleUrl>#mapPoly-teal</styleUrl>" in kml
    # The TMC pin it covers is written with nothing after it.
    tmc_folder = kml[kml.index("<Folder><name>TMC</name>") : kml.index("<Folder><name>DWY</name>")]
    assert '<Placemark id="tmc-pin-001">' in tmc_folder
    assert "<Polygon>" not in tmc_folder


def test_a_teal_area_leaves_every_other_area_yellow():
    """Two styles side by side: the teal one is only the teal area's, and the
    yellow one keeps its id, its width and its opacity for everything else."""
    tmc = ExportPin(id="tmc-a", lat=40.6, lon=-73.9)
    dwy = ExportPin(id="dwy-a", lat=40.5, lon=-73.5, type="DWY")
    polygons = [
        study_area("tmc-a", 40.6, -73.9),
        MapPolygon(name="Driveway", ring=SQUARE, color="teal"),
        MapPolygon(name="Loose", ring=[
            LatLon(lat=10.0, lon=10.0), LatLon(lat=10.0, lon=11.0), LatLon(lat=11.0, lon=11.0),
        ]),
    ]
    kml = build_kml([dwy, tmc], polygons)
    assert YELLOW_AREA in kml and TEAL_AREA in kml
    assert kml.index('id="mapPoly"') < kml.index('id="mapPoly-teal"')
    assert kml.count("<styleUrl>#mapPoly</styleUrl>") == 2
    assert kml.count("<styleUrl>#mapPoly-teal</styleUrl>") == 1
    teal_at = kml.index("<styleUrl>#mapPoly-teal</styleUrl>")
    assert kml.rindex("<name>", 0, teal_at) == kml.index("<name>Driveway</name>")


def test_an_area_keeps_its_teal_wherever_it_is_filed():
    """The color is the area's own, set when it was made: filed in the trailing
    Polygons folder, or under a pin that is not DWY, it is still teal."""
    kml = build_kml(
        [Pin(lat=10.0, lon=10.0, type="TMC")],
        [MapPolygon(name="Driveway", ring=SQUARE, color="teal")],
    )
    assert kml.index("<Folder><name>Polygons</name>") < kml.index("<styleUrl>#mapPoly-teal</styleUrl>")


def test_a_dwy_pin_and_its_teal_area_survive_a_round_trip():
    pin = ExportPin(id="dwy-a", lat=40.5, lon=-73.5, type="DWY", custom_id="821007")
    kml = build_kml([pin], [MapPolygon(name="Driveway", ring=SQUARE, color="teal")])
    pins, polygons, _paths, _cameras, _icons, skipped = parse_kml_text(kml)
    assert skipped == 0
    assert [(p.type, p.custom_id) for p in pins] == [("DWY", "821007")]
    assert build_names(pins) == ["DWY-001 821007"]
    assert [(p.name, p.color) for p in polygons] == [("Driveway", "teal")]
    # And written again, it is the same two styles.
    again = build_kml(pins, polygons)
    assert DWY_PUSHPIN in again and TEAL_AREA in again


def test_a_renamed_dwy_folder_keeps_its_place_between_atr_and_other():
    pins = [
        Pin(lat=40.2, lon=-73.2, type="OTHER"),
        Pin(lat=40.1, lon=-73.1, type="DWY"),
        Pin(lat=40.0, lon=-73.0, type="ATR"),
    ]
    kml = build_kml(pins, study_folders={"DWY": "Driveways"})
    assert "<Folder><name>DWY</name>" not in kml
    assert (
        kml.index("<Folder><name>ATR</name>")
        < kml.index("<Folder><name>Driveways</name>")
        < kml.index("<Folder><name>OTHER</name>")
    )
