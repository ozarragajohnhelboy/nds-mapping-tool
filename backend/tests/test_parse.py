import csv
import io
import json
import zipfile
from xml.sax.saxutils import escape

import pytest

from app.constants import TEMPLATE_REGION_NAMES
from app.models import ImportMetadata
from app.naming import build_names
from app.kml_io import (
    ParseError,
    parse_csv_bytes,
    parse_kml_text,
    parse_location_file,
    parse_route_file,
    parse_upload,
    parse_xlsx_bytes,
)

KML_TEMPLATE = """<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>{body}</Document></kml>"""


def test_parse_sample_kmz_yields_11_source_pins_and_2_cameras(sample_input_kmz):
    """The sample is a real client file: 13 points, two of them cameras.

    Those two wear Google Earth's stock camera icon, which is the client saying
    what they are, so they come in as cameras rather than as pins for an analyst
    to classify.
    """
    pins, _polygons, _paths, cameras, _icons, skipped = parse_upload("sample_input.kmz", sample_input_kmz)
    assert len(pins) == 11
    assert skipped == 0
    assert all(p.type == "SOURCE" for p in pins)
    # No location details yet: a client's file says nothing about cameras or
    # people, and an empty count is not a count of one (DEV-365).
    assert all(p.persons is None and p.camera_count is None for p in pins)
    assert all(p.location_notes == "" and p.atr_color_key == "red" for p in pins)
    assert pins[0].orig_name == "TMC-001"
    # The file's own folders, kept level for level — for the cameras too.
    assert pins[0].source_folder[-1] == "TMC"
    assert pins[-1].source_folder[-1] == "CAM"
    assert [c.name for c in cameras] == ["CAM-001", "CAM-002"]
    assert all(c.source_folder[-1] == "CAM" for c in cameras)


def test_polygon_placemarks_become_display_overlays_not_pins():
    body = (
        "<Placemark><name>Pin A</name><Point><coordinates>-73.9,40.6,0</coordinates>"
        "</Point></Placemark>"
        "<Placemark><name>Untitled Polygon</name><Polygon><outerBoundaryIs><LinearRing>"
        "<coordinates>-73.9,40.6,0 -73.8,40.6,0 -73.8,40.5,0 -73.9,40.6,0</coordinates>"
        "</LinearRing></outerBoundaryIs></Polygon></Placemark>"
    )
    pins, polygons, _paths, _cameras, _icons, skipped = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert [p.orig_name for p in pins] == ["Pin A"]  # polygon is not a pin
    assert skipped == 0
    assert len(polygons) == 1
    assert polygons[0].name == "Untitled Polygon"
    assert len(polygons[0].ring) == 4
    assert (polygons[0].ring[0].lon, polygons[0].ring[0].lat) == (-73.9, 40.6)


def test_polygon_with_too_few_points_is_dropped():
    body = (
        "<Placemark><Polygon><outerBoundaryIs><LinearRing>"
        "<coordinates>-73.9,40.6,0 -73.8,40.6,0</coordinates>"
        "</LinearRing></outerBoundaryIs></Polygon></Placemark>"
    )
    _pins, polygons, _paths, _cameras, _icons, _skipped = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert polygons == []


# A line arrives wearing a color, and the app draws from a fixed palette. What
# it is read as is what it will be re-exported as, so a file that goes out
# yellow has to come back yellow — and a client's own line, in a color the
# palette has no name for, has to land somewhere rather than being dropped.
LINE_BODY = (
    "<Placemark><name>Untitled Path</name>{style}<LineString>"
    "<coordinates>-73.9,40.6,0 -73.8,40.5,0</coordinates></LineString></Placemark>"
)


def test_a_line_drawn_in_yellow_comes_back_a_yellow_path():
    body = '<Style id="mapPath-ylw"><LineStyle><color>ff00ffff</color></LineStyle></Style>' + (
        LINE_BODY.format(style="<styleUrl>#mapPath-ylw</styleUrl>")
    )
    _pins, _polygons, paths, _cameras, _icons, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert [p.color for p in paths] == ["ylw"]


def test_an_inline_line_style_is_read_the_same_as_a_shared_one():
    style = "<Style><LineStyle><color>7fad448e</color></LineStyle></Style>"
    body = LINE_BODY.format(style=style)
    _pins, _polygons, paths, _cameras, _icons, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
    # Alpha is ignored: a half-transparent purple is still purple.
    assert [p.color for p in paths] == ["purple"]


def test_a_style_map_carries_a_line_color_the_way_it_carries_an_icon():
    body = (
        '<Style id="normalLine"><LineStyle><color>ff0000ff</color></LineStyle></Style>'
        '<StyleMap id="lineMap"><Pair><key>normal</key><styleUrl>#normalLine</styleUrl></Pair>'
        "</StyleMap>" + LINE_BODY.format(style="<styleUrl>#lineMap</styleUrl>")
    )
    _pins, _polygons, paths, _cameras, _icons, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert [p.color for p in paths] == ["red"]


def test_a_line_in_a_color_the_palette_has_no_name_for_arrives_green():
    body = LINE_BODY.format(style="<Style><LineStyle><color>ffe07f3f</color></LineStyle></Style>")
    _pins, _polygons, paths, _cameras, _icons, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert [p.color for p in paths] == ["grn"]


def test_a_line_with_no_style_at_all_arrives_green():
    _pins, _polygons, paths, _cameras, _icons, _ = parse_kml_text(
        KML_TEMPLATE.format(body=LINE_BODY.format(style=""))
    )
    assert [p.color for p in paths] == ["grn"]


def test_nameless_placemark_defaults_to_pin():
    body = "<Placemark><Point><coordinates>-73.9,40.6</coordinates></Point></Placemark>"
    pins, _polygons, _paths, _cameras, _icons, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert pins[0].orig_name == "Pin"
    assert (pins[0].lon, pins[0].lat) == (-73.9, 40.6)


def test_older_app_export_recovers_types_names_fields_and_color():
    body = (
        '<Placemark id="tmc-pin-001"><name>RED-001 21 (3 PERSON)</name>'
        '<styleUrl>#tmcPin</styleUrl><Point><coordinates>-73.1,40.1,0</coordinates>'
        '</Point></Placemark>'
        '<Placemark id="atr-pin-001"><name>ATR-001</name>'
        '<styleUrl>#atrPinRed</styleUrl><Point><coordinates>-73.2,40.2,0</coordinates>'
        '</Point></Placemark>'
        '<Placemark id="other-pin-001"><name>DWY-212</name>'
        '<styleUrl>#otherPin-purple</styleUrl><Point><coordinates>-73.3,40.3,0</coordinates>'
        '</Point></Placemark>'
    )

    pins, _polygons, _paths, _cameras, _icons, skipped = parse_kml_text(KML_TEMPLATE.format(body=body))

    assert skipped == 0
    assert [pin.type for pin in pins] == ["TMC", "ATR", "OTHER"]
    assert pins[0].label == "RED"
    assert pins[0].tmc_duration == "21"
    assert pins[0].persons == 3
    assert pins[1].atr_color_key == "red"
    assert pins[2].label == "DWY"
    assert pins[2].other_suffix == "212"
    assert pins[2].other_color_key == "purple"


# ── DWY (DEV-358) ───────────────────────────────────────────────────────────


def test_an_export_without_metadata_recovers_a_dwy_pin_by_its_id():
    """What an OTHER pin labelled "DWY" above was a workaround for: a study type
    of its own, recovered like the others when the metadata is missing."""
    body = (
        '<Placemark id="dwy-pin-002"><name>DWY-002</name><styleUrl>#dwyPin</styleUrl>'
        "<Point><coordinates>-73.3,40.3,0</coordinates></Point></Placemark>"
    )
    pins, *_ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert [(p.type, p.label, p.other_suffix, p.name_override) for p in pins] == [
        ("DWY", "", "", "")
    ]


AREA_BODY = (
    "<Placemark><name>{name}</name>{style}<Polygon><outerBoundaryIs><LinearRing>"
    "<coordinates>-73.9,40.6,0 -73.8,40.6,0 -73.8,40.5,0 -73.9,40.6,0</coordinates>"
    "</LinearRing></outerBoundaryIs></Polygon></Placemark>"
)


def test_an_area_outlined_in_the_apps_teal_comes_back_teal():
    body = (
        '<Style id="mapPoly-teal"><LineStyle><color>ff808000</color><width>3</width>'
        "</LineStyle><PolyStyle><color>4d808000</color></PolyStyle></Style>"
        + AREA_BODY.format(name="Driveway", style="<styleUrl>#mapPoly-teal</styleUrl>")
        # Alpha is ignored, as for a path: a fainter teal border is still teal.
        + AREA_BODY.format(
            name="Faint", style="<Style><LineStyle><color>7f808000</color></LineStyle></Style>"
        )
    )
    _pins, polygons, *_ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert [(p.name, p.color) for p in polygons] == [("Driveway", "teal"), ("Faint", "teal")]


def test_an_area_in_any_other_color_comes_back_the_usual_yellow():
    body = (
        '<Style id="mapPoly"><LineStyle><color>ff00ffff</color></LineStyle></Style>'
        + AREA_BODY.format(name="Study area", style="<styleUrl>#mapPoly</styleUrl>")
        + AREA_BODY.format(
            name="Red", style="<Style><LineStyle><color>ff0000ff</color></LineStyle></Style>"
        )
        + AREA_BODY.format(name="Bare", style="")
    )
    _pins, polygons, *_ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert [p.color for p in polygons] == ["", "", ""]


# ── ATR pin colors (DEV-357) ────────────────────────────────────────────────
# An ATR pin is red, green or purple, and the color is the pin's own. Files and
# rows written before that was a choice say only whether speed was requested —
# the old South Central toggle, which turned the pin green — and each has to
# open showing the color it was exported in.


def atr_placemark(style: str, payload: dict | None = None) -> str:
    """An app ATR placemark in the given style, with our metadata if given."""
    metadata = (
        f'<ExtendedData><Data name="ndsMappingToolPin"><value>{escape(json.dumps(payload))}'
        "</value></Data></ExtendedData>"
        if payload is not None
        else ""
    )
    return (
        f'<Placemark id="atr-pin-001"><name>ATR-001</name><styleUrl>#{style}</styleUrl>'
        f"{metadata}<Point><coordinates>-73.2,40.2,0</coordinates></Point></Placemark>"
    )


@pytest.mark.parametrize(
    ("style", "color"),
    [("atrPinRed", "red"), ("atrPinGreen", "grn"), ("atrPinPurple", "purple")],
)
def test_an_export_without_metadata_is_read_by_its_atr_style(style, color):
    pins, *_ = parse_kml_text(KML_TEMPLATE.format(body=atr_placemark(style)))
    assert pins[0].type == "ATR"
    assert pins[0].atr_color_key == color


@pytest.mark.parametrize("color", ["red", "grn", "purple"])
def test_our_metadata_brings_back_the_color_the_pin_was_given(color):
    """The metadata wins over the style, which is only how it was drawn."""
    payload = {"type": "ATR", "origName": "ATR-001", "atrColorKey": color}
    pins, *_ = parse_kml_text(KML_TEMPLATE.format(body=atr_placemark("atrPinRed", payload)))
    assert pins[0].atr_color_key == color


@pytest.mark.parametrize(("speed_request", "color"), [(True, "grn"), (False, "red")])
def test_an_export_from_before_atr_colors_keeps_the_color_it_showed(speed_request, color):
    """Its metadata says speedRequest, and nothing about a color."""
    payload = {"type": "ATR", "origName": "ATR-001", "speedRequest": speed_request}
    style = "atrPinGreen" if speed_request else "atrPinRed"
    pins, *_ = parse_kml_text(KML_TEMPLATE.format(body=atr_placemark(style, payload)))
    assert pins[0].atr_color_key == color
    # Read once, on the way in: the pin carries a color from here on, and the
    # old flag is not written back out.
    assert "speedRequest" not in pins[0].model_dump(by_alias=True)


def test_a_color_this_build_does_not_know_does_not_lose_the_pin():
    """Settled like a missing one, rather than turning the whole pin away."""
    payload = {"type": "ATR", "origName": "ATR-001", "atrColorKey": "teal", "atrVolume": True}
    pins, *_ = parse_kml_text(KML_TEMPLATE.format(body=atr_placemark("atrPinRed", payload)))
    assert pins[0].atr_color_key == "red"
    assert pins[0].atr_volume is True


# ── ATR names written before the study checkboxes (DEV-355) ─────────────────
# The duration and count-type fields those names were composed from are gone,
# and "48-HR VOLUME CLASS (2 MACHINES)" cannot be spelled with Volume/Class/
# Speed/Large. Reopening such a file must not quietly shorten the name the
# client already has, so it is kept the way any chosen name is kept — as an
# override, which an analyst can clear to move the pin onto the new checkboxes.


def test_an_old_atr_export_keeps_the_name_its_count_type_built():
    body = (
        '<Placemark id="atr-pin-001">'
        '<name>ATR-001 48-HR VOLUME CLASS (2 MACHINES)</name>'
        '<styleUrl>#atrPinRed</styleUrl><Point><coordinates>-73.2,40.2,0</coordinates>'
        '</Point></Placemark>'
        '<Placemark id="atr-pin-002"><name>ATR-002</name>'
        '<styleUrl>#atrPinRed</styleUrl><Point><coordinates>-73.3,40.3,0</coordinates>'
        '</Point></Placemark>'
    )

    pins, _polygons, _paths, _cameras, _icons, _ = parse_kml_text(KML_TEMPLATE.format(body=body))

    assert build_names(pins) == ["ATR-001 48-HR VOLUME CLASS (2 MACHINES)", "ATR-002"]
    # Nothing is ticked: the old settings have no equivalent among the new ones.
    assert not any(p.atr_volume or p.atr_class or p.atr_speed or p.atr_large for p in pins)
    # A bare name is already what the new rule builds, so it is left to it.
    assert pins[1].name_override == ""


def test_a_saved_atr_from_before_the_checkboxes_keeps_its_name():
    """The same promise on the metadata path, where the old fields are stored."""
    payload = json.dumps({
        "type": "ATR",
        "origName": "ATR-001",
        "atrSubtypeSelect": "24-HR VOLUME CLASS",
        "atrDurationCustom": "48",
    })
    body = (
        '<Placemark><name>ATR-001 48-HR VOLUME CLASS</name>'
        f'<ExtendedData><Data name="ndsMappingToolPin"><value>{escape(payload)}</value>'
        "</Data></ExtendedData>"
        "<Point><coordinates>-73.2,40.2,0</coordinates></Point></Placemark>"
    )

    pins, _polygons, _paths, _cameras, _icons, _ = parse_kml_text(KML_TEMPLATE.format(body=body))

    assert pins[0].name_override == "ATR-001 48-HR VOLUME CLASS"
    assert build_names(pins) == ["ATR-001 48-HR VOLUME CLASS"]


def test_a_saved_atr_with_nothing_set_is_left_to_the_new_rule():
    """An untouched ATR pin from an old save has no name to preserve."""
    payload = json.dumps({
        "type": "ATR",
        "origName": "ATR-001",
        "atrSubtypeSelect": "",
        "atrDurationCustom": "",
    })
    body = (
        '<Placemark><name>ATR-001</name>'
        f'<ExtendedData><Data name="ndsMappingToolPin"><value>{escape(payload)}</value>'
        "</Data></ExtendedData>"
        "<Point><coordinates>-73.2,40.2,0</coordinates></Point></Placemark>"
    )

    pins, _polygons, _paths, _cameras, _icons, _ = parse_kml_text(KML_TEMPLATE.format(body=body))

    assert pins[0].name_override == ""
    assert build_names(pins) == ["ATR-001"]


def test_unrecognized_external_kml_arrives_unclassified():
    body = (
        '<Placemark><name>ATR-999</name><styleUrl>#some-red-style</styleUrl>'
        '<Point><coordinates>-73.9,40.6,0</coordinates></Point></Placemark>'
    )
    pins, _polygons, _paths, _cameras, _icons, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert pins[0].type == "SOURCE"
    assert pins[0].orig_name == "ATR-999"


CLIENT_KML = """<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <StyleMap id="msn_red-pushpin">
    <Pair><key>normal</key><styleUrl>#sn_red-pushpin</styleUrl></Pair>
    <Pair><key>highlight</key><styleUrl>#sh_red-pushpin</styleUrl></Pair>
  </StyleMap>
  <Style id="sn_red-pushpin"><IconStyle>
    <Icon><href>http://maps.google.com/mapfiles/kml/pushpin/red-pushpin.png</href></Icon>
  </IconStyle></Style>
  <Folder><name>North Points</name>
    <Placemark><name>W 9th St</name><description>Speed humps</description>
      <styleUrl>#msn_red-pushpin</styleUrl>
      <Point><coordinates>-81.96,28.06,0</coordinates></Point></Placemark>
    <Folder><name>Side streets</name>
      <Placemark><name>Bon Air St</name>
        <Point><coordinates>-81.95,28.05,0</coordinates></Point></Placemark>
    </Folder>
  </Folder>
</Document></kml>"""


def test_client_kml_keeps_names_colors_folders_and_descriptions():
    pins, _polygons, _paths, _cameras, _icons, skipped = parse_kml_text(CLIENT_KML)

    assert skipped == 0
    assert [p.type for p in pins] == ["SOURCE", "SOURCE"]
    assert [p.orig_name for p in pins] == ["W 9th St", "Bon Air St"]
    # The client's name is the pin's name, not just a note about where it came
    # from — it survives being classified later.
    assert [p.source_name for p in pins] == ["W 9th St", "Bon Air St"]
    # Colour is reached through the StyleMap's "normal" pair, as Google Earth
    # writes it — never straight off the placemark's styleUrl.
    assert pins[0].source_color_key == "red"
    assert pins[0].description == "Speed humps"
    assert pins[0].source_folder == ["North Points"]
    assert pins[1].source_folder == ["North Points", "Side streets"]
    # No recognizable icon at all: no colour claimed, and the export falls back.
    assert pins[1].source_color_key == ""


def test_folder_name_containing_a_slash_stays_one_level():
    body = (
        "<Folder><name>Counts due 7/9/26</name>"
        "<Placemark><name>A</name><Point><coordinates>-73.9,40.6,0</coordinates>"
        "</Point></Placemark></Folder>"
    )
    pins, _polygons, _paths, _cameras, _icons, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert pins[0].source_folder == ["Counts due 7/9/26"]


def test_unnamed_folder_does_not_borrow_a_placemark_name():
    body = (
        "<Folder><Placemark><name>A</name>"
        "<Point><coordinates>-73.9,40.6,0</coordinates></Point></Placemark></Folder>"
    )
    pins, _polygons, _paths, _cameras, _icons, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert pins[0].source_folder == []


def test_malformed_coordinates_are_skipped_and_counted():
    body = (
        "<Placemark><Point><coordinates>not,numbers</coordinates></Point></Placemark>"
        "<Placemark><Point><coordinates>-73.9,40.6,0</coordinates></Point></Placemark>"
    )
    pins, _polygons, _paths, _cameras, _icons, skipped = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert len(pins) == 1
    assert skipped == 1


def test_invalid_xml_raises_parse_error():
    with pytest.raises(ParseError):
        parse_kml_text("this is not xml <<<")


def test_unsupported_extension_raises():
    with pytest.raises(ParseError):
        parse_upload("notes.txt", b"hello")


def test_csv_basic_rows_and_header_skip():
    data = b'Street,City,State\n"Main St, Suite 2",Brooklyn,NY\nBroadway,,NY\n\n'
    rows = parse_csv_bytes(data)
    assert len(rows) == 2
    assert rows[0].street == "Main St, Suite 2"  # quoted comma preserved
    assert rows[0].address == "Main St, Suite 2, Brooklyn, NY"
    assert rows[1].address == "Broadway, NY"  # empty city dropped from address


def test_csv_without_header_keeps_first_row():
    rows = parse_csv_bytes(b"1st Ave,Queens,NY\n2nd Ave,Queens,NY\n")
    assert [r.street for r in rows] == ["1st Ave", "2nd Ave"]


def test_csv_utf8_bom_and_blank_cells():
    rows = parse_csv_bytes("﻿Main St,Paris,TX\n,,\n".encode("utf-8"))
    assert len(rows) == 1
    assert rows[0].city == "Paris"


def test_csv_empty_file():
    assert parse_csv_bytes(b"") == []


def make_simple_xlsx() -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr(
            "[Content_Types].xml",
            """<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
</Types>""",
        )
        archive.writestr(
            "xl/workbook.xml",
            """<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>
</workbook>""",
        )
        archive.writestr(
            "xl/_rels/workbook.xml.rels",
            """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>""",
        )
        archive.writestr(
            "xl/worksheets/sheet1.xml",
            """<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t>Street</t></is></c>
      <c r="B1" t="inlineStr"><is><t>City</t></is></c>
      <c r="C1" t="inlineStr"><is><t>State</t></is></c>
    </row>
    <row r="2">
      <c r="A2" t="inlineStr"><is><t>Creek Rd &amp; CR 40</t></is></c>
      <c r="B2" t="inlineStr"><is><t>Hyde Park</t></is></c>
      <c r="C2" t="inlineStr"><is><t>NY</t></is></c>
    </row>
  </sheetData>
</worksheet>""",
        )
    return out.getvalue()


def test_xlsx_basic_rows_and_header_skip():
    rows = parse_xlsx_bytes(make_simple_xlsx())
    assert len(rows) == 1
    assert rows[0].street == "Creek Rd & CR 40"
    assert rows[0].address == "Creek Rd & CR 40, Hyde Park, NY"


# ── The client's own Custom ID ──────────────────────────────────────────────
# A route list can carry the client's reference for each location alongside the
# address. The route import numbers its ATR pins by it — see test_naming.py.


def test_csv_reads_a_custom_id_column():
    data = b"Street,City,State,Custom ID\nCreek Rd & NY 9G,Hyde Park,NY,821007\n"
    rows = parse_csv_bytes(data)
    assert [r.custom_id for r in rows] == ["821007"]
    # The id is not part of the address the row geocodes from.
    assert rows[0].address == "Creek Rd & NY 9G, Hyde Park, NY"


@pytest.mark.parametrize("heading", ["Custom ID", "CustomID", "custom_id", "CUSTOM-ID"])
def test_custom_id_heading_is_read_however_it_is_spelled(heading):
    data = f"Street,City,State,{heading}\nMain St,Austin,TX,42\n".encode()
    assert parse_csv_bytes(data)[0].custom_id == "42"


def test_custom_id_column_can_sit_anywhere():
    data = b"Custom ID,State,Street,City\n821014,NY,CR 27,East Fishkill\n"
    row = parse_csv_bytes(data)[0]
    assert (row.custom_id, row.street, row.city) == ("821014", "CR 27", "East Fishkill")


def test_rows_without_a_custom_id_column_carry_none():
    rows = parse_csv_bytes(b"Street,City,State\nMain St,Austin,TX\n")
    assert rows[0].custom_id == ""


def test_a_fourth_column_is_not_read_as_an_id_without_the_heading():
    """No heading means no ids — the column is whatever the client keeps there."""
    rows = parse_csv_bytes(b"1st Ave,Queens,NY,notes about the site\n")
    assert rows[0].custom_id == ""


def test_blank_custom_id_cells_stay_blank():
    data = b"Street,City,State,Custom ID\nMain St,Austin,TX,\nOak St,Austin,TX,821017\n"
    assert [r.custom_id for r in parse_csv_bytes(data)] == ["", "821017"]


def test_a_custom_id_keeps_its_leading_zeros():
    data = b"Street,City,State,Custom ID\nMain St,Austin,TX,000042\n"
    assert parse_csv_bytes(data)[0].custom_id == "000042"


def make_custom_id_xlsx() -> bytes:
    """The sample workbook's shape: a Custom ID column holding numeric cells."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr(
            "[Content_Types].xml",
            """<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
</Types>""",
        )
        archive.writestr(
            "xl/workbook.xml",
            """<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>
</workbook>""",
        )
        archive.writestr(
            "xl/_rels/workbook.xml.rels",
            """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>""",
        )
        archive.writestr(
            "xl/worksheets/sheet1.xml",
            """<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t>Street</t></is></c>
      <c r="B1" t="inlineStr"><is><t>City</t></is></c>
      <c r="C1" t="inlineStr"><is><t>State</t></is></c>
      <c r="D1" t="inlineStr"><is><t>Custom ID</t></is></c>
    </row>
    <row r="2">
      <c r="A2" t="inlineStr"><is><t>Creek Rd &amp; CR 40</t></is></c>
      <c r="B2" t="inlineStr"><is><t>Hyde Park</t></is></c>
      <c r="C2" t="inlineStr"><is><t>NY</t></is></c>
      <c r="D2" s="2"><v>821007</v></c>
    </row>
    <row r="3">
      <c r="A3" t="inlineStr"><is><t>CR 27 &amp; I 84</t></is></c>
      <c r="B3" t="inlineStr"><is><t>East Fishkill</t></is></c>
      <c r="C3" t="inlineStr"><is><t>NY</t></is></c>
      <c r="D3"><v>821014.0</v></c>
    </row>
  </sheetData>
</worksheet>""",
        )
    return out.getvalue()


def test_xlsx_reads_a_custom_id_column():
    rows = parse_xlsx_bytes(make_custom_id_xlsx())
    # The second id is what a spreadsheet can hand over for a cell reading
    # 821014; an id is a reference, not a quantity, so the ".0" is dropped.
    assert [r.custom_id for r in rows] == ["821007", "821014"]
    assert rows[0].address == "Creek Rd & CR 40, Hyde Park, NY"


# ── The prepped (Location, Coordinates) layout ──────────────────────────────
# A list somebody has already put coordinates against. Nothing in one needs
# geocoding: the row says where it is, and the Location cell is what it is
# called rather than an address to look up.


COORDINATES_CSV = (
    b"Location,Coordinates,Custom_ID\n"
    b'W. Belleview Ave and S. Hawthorn,"39.624046, -105.027586",ABC-12345\n'
    b'3600 W Berry Ave,"39.616850, -105.036116",ABC-12346\n'
)


def test_coordinates_layout_reads_location_coordinates_and_id():
    rows = parse_csv_bytes(COORDINATES_CSV)
    assert [(r.lat, r.lon) for r in rows] == [
        (39.624046, -105.027586),
        (39.616850, -105.036116),
    ]
    assert [r.custom_id for r in rows] == ["ABC-12345", "ABC-12346"]
    # Location is what the place is called, in the field every reader
    # downstream takes a row's name from.
    assert [r.street for r in rows] == ["W. Belleview Ave and S. Hawthorn", "3600 W Berry Ave"]
    assert rows[0].address == "W. Belleview Ave and S. Hawthorn"


def test_the_coordinate_pair_is_latitude_first():
    """The order a prepped file is written in — the reverse of KML's own."""
    row = parse_csv_bytes(b'Location,Coordinates\nMineral Ave,"39.573490, -105.003673"\n')[0]
    assert (row.lat, row.lon) == (39.573490, -105.003673)


@pytest.mark.parametrize(
    "cell",
    ["39.624046, -105.027586", "39.624046,-105.027586", "39.624046 -105.027586", "  39.624046 , -105.027586  "],
)
def test_a_coordinate_pair_is_read_however_it_was_spaced(cell):
    row = parse_csv_bytes(f'Location,Coordinates\nA corner,"{cell}"\n'.encode())[0]
    assert (row.lat, row.lon) == (39.624046, -105.027586)


def test_the_custom_id_column_is_optional_in_a_prepped_file():
    """No Custom_ID heading is not an error — the rows simply carry no ids."""
    rows = parse_csv_bytes(b'Location,Coordinates\nMain St,"39.62, -105.02"\n')
    assert [(r.custom_id, r.lat) for r in rows] == [("", 39.62)]


def test_a_blank_custom_id_cell_in_a_prepped_file_stays_blank():
    data = (
        b"Location,Coordinates,Custom_ID\n"
        b'Main St,"39.62, -105.02",\n'
        b'Oak St,"39.63, -105.03",ABC-12351\n'
    )
    assert [r.custom_id for r in parse_csv_bytes(data)] == ["", "ABC-12351"]


def test_a_prepped_row_reads_no_city_or_state_positionally():
    """Column 2 of such a file is the coordinate pair, not a city.

    The address layout's positional fallback would otherwise read the pair as a
    city and the id as a state, and geocode the row from the three joined up.
    """
    row = parse_csv_bytes(COORDINATES_CSV)[0]
    assert (row.city, row.state) == ("", "")
    assert row.address == "W. Belleview Ave and S. Hawthorn"


def test_an_unreadable_coordinate_cell_leaves_the_row_to_be_geocoded():
    data = b'Location,Coordinates\n"1200 W. Mineral Ave, Littleton CO",TBC\n'
    row = parse_csv_bytes(data)[0]
    assert (row.lat, row.lon) == (None, None)
    assert row.address == "1200 W. Mineral Ave, Littleton CO"


def test_coordinates_outside_the_globe_are_not_a_location():
    data = b'Location,Coordinates\nSomewhere,"391.62, -105.02"\n'
    assert (parse_csv_bytes(data)[0].lat, parse_csv_bytes(data)[0].lon) == (None, None)


def test_a_row_that_only_says_where_it_is_is_still_a_row():
    """The coordinate is the location; the label is the trimming."""
    rows = parse_csv_bytes(b'Location,Coordinates\n,"39.62, -105.02"\n')
    assert [(r.street, r.lat, r.lon) for r in rows] == [("", 39.62, -105.02)]


def test_a_coordinates_column_is_read_alongside_an_address():
    """A file naming both is a file that has already placed its addresses."""
    data = b'Street,City,State,Coordinates\nMain St,Austin,TX,"30.26, -97.74"\n'
    row = parse_csv_bytes(data)[0]
    assert (row.lat, row.lon) == (30.26, -97.74)
    assert row.address == "Main St, Austin, TX"


def test_an_address_list_still_carries_no_coordinates():
    rows = parse_csv_bytes(b"Street,City,State\nMain St,Austin,TX\n")
    assert (rows[0].lat, rows[0].lon) == (None, None)


def test_a_headerless_address_list_is_unaffected():
    """Three columns and no header is the layout it always was."""
    rows = parse_csv_bytes(b"1st Ave,Queens,NY\n")
    assert (rows[0].street, rows[0].city, rows[0].state) == ("1st Ave", "Queens", "NY")
    assert (rows[0].lat, rows[0].lon) == (None, None)


def make_coordinates_xlsx() -> bytes:
    """A prepped workbook: Location, Coordinates and an alphanumeric id."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr(
            "[Content_Types].xml",
            """<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
</Types>""",
        )
        archive.writestr(
            "xl/workbook.xml",
            """<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>
</workbook>""",
        )
        archive.writestr(
            "xl/_rels/workbook.xml.rels",
            """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>""",
        )
        archive.writestr(
            "xl/worksheets/sheet1.xml",
            """<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t>Location</t></is></c>
      <c r="B1" t="inlineStr"><is><t>Coordinates</t></is></c>
      <c r="C1" t="inlineStr"><is><t>Custom_ID</t></is></c>
    </row>
    <row r="2">
      <c r="A2" t="inlineStr"><is><t>5300 S Irving St</t></is></c>
      <c r="B2" t="inlineStr"><is><t>39.618748, -105.030289</t></is></c>
      <c r="C2" t="inlineStr"><is><t>ABC-12347</t></is></c>
    </row>
    <row r="3">
      <c r="A3" t="inlineStr"><is><t>2200 W Ridge Road</t></is></c>
      <c r="B3" t="inlineStr"><is><t>39.599578, -105.014023</t></is></c>
    </row>
  </sheetData>
</worksheet>""",
        )
    return out.getvalue()


def test_xlsx_reads_the_prepped_layout():
    rows = parse_xlsx_bytes(make_coordinates_xlsx())
    assert [(r.street, r.lat, r.lon, r.custom_id) for r in rows] == [
        ("5300 S Irving St", 39.618748, -105.030289, "ABC-12347"),
        ("2200 W Ridge Road", 39.599578, -105.014023, ""),
    ]


def test_parse_location_file_routes_both_layouts_by_extension():
    assert parse_location_file("prepped.csv", COORDINATES_CSV).rows[0].lat == 39.624046
    assert parse_location_file("prepped.xlsx", make_coordinates_xlsx()).rows[0].lat == 39.618748
    with pytest.raises(ParseError):
        parse_location_file("prepped.txt", COORDINATES_CSV)


# ── Route lists ─────────────────────────────────────────────────────────────
# One row per route rather than one per point: the road the count runs along,
# the two cross streets it runs between, and the id, city and state both of
# those ends share. Splitting a row into its two ends is all this layout asks
# for — from there an end is an ordinary location like any other.

ROUTE_CSV = (
    b"Main Road,Beginning,Ending ,Custom_ID,City,State\n"
    b"Creek Rd,East Dorsey Ln,NY 9G,821007,Hyde Park,NY\n"
    b"Lime Kiln Rd,I 84 Overpass,NY 52,821014,East Fishkill,NY\n"
)


def _xlsx_cell(ref: str, value: str | int | float) -> str:
    """One cell: a number where Excel would keep one, else an inline string."""
    if isinstance(value, (int, float)):
        return f'<c r="{ref}"><v>{value}</v></c>'
    return f'<c r="{ref}" t="inlineStr"><is><t>{escape(value)}</t></is></c>'


def make_xlsx_of(rows: list[list[str | int | float]]) -> bytes:
    """The smallest workbook holding these cells — strings written inline, and
    numbers as numbers, the way Excel stores a date."""
    columns = "ABCDEFGH"
    sheet_rows = "".join(
        '<row r="{}">{}</row>'.format(
            index,
            "".join(
                _xlsx_cell(f"{columns[column]}{index}", value)
                for column, value in enumerate(row)
            ),
        )
        for index, row in enumerate(rows, start=1)
    )
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr(
            "[Content_Types].xml",
            """<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
</Types>""",
        )
        archive.writestr(
            "xl/workbook.xml",
            """<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>
</workbook>""",
        )
        archive.writestr(
            "xl/_rels/workbook.xml.rels",
            """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>""",
        )
        archive.writestr(
            "xl/worksheets/sheet1.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            f"<sheetData>{sheet_rows}</sheetData></worksheet>",
        )
    return out.getvalue()


def make_route_xlsx() -> bytes:
    """The same two routes as ROUTE_CSV, as a workbook."""
    return make_xlsx_of(
        [
            ["Main Road", "Beginning", "Ending", "Custom_ID", "City", "State"],
            ["Creek Rd", "East Dorsey Ln", "NY 9G", "821007", "Hyde Park", "NY"],
            ["Lime Kiln Rd", "I 84 Overpass", "NY 52", "821014", "East Fishkill", "NY"],
        ]
    )


def test_route_row_becomes_two_junctions_on_the_same_road():
    pairs = parse_route_file("routes.csv", ROUTE_CSV).pairs
    assert len(pairs) == 2
    pair = pairs[0]
    beginning, ending = pair.beginning, pair.ending
    assert beginning.street == "Creek Rd & East Dorsey Ln"
    assert ending.street == "Creek Rd & NY 9G"
    assert beginning.address == "Creek Rd & East Dorsey Ln, Hyde Park, NY"
    assert ending.address == "Creek Rd & NY 9G, Hyde Park, NY"


def test_both_ends_of_a_route_share_the_rows_city_state_and_id():
    """The one fact two separate files could contradict each other about."""
    pair = parse_route_file("routes.csv", ROUTE_CSV).pairs[1]
    beginning, ending = pair.beginning, pair.ending
    assert (beginning.city, beginning.state) == ("East Fishkill", "NY")
    assert (ending.city, ending.state) == ("East Fishkill", "NY")
    assert beginning.custom_id == ending.custom_id == "821014"


def test_route_ends_are_geocoded_rather_than_taken_at_their_word():
    """Nothing in this layout says where a junction is, so both ends go looking."""
    pair = parse_route_file("routes.csv", ROUTE_CSV).pairs[0]
    beginning, ending = pair.beginning, pair.ending
    assert (beginning.lat, beginning.lon) == (None, None)
    assert (ending.lat, ending.lon) == (None, None)


@pytest.mark.parametrize("heading", ["Main Road", "MAIN ROAD", "main_road", "Road", "Street"])
def test_the_main_road_column_is_read_however_it_is_spelled(heading):
    data = f"{heading},Beginning,Ending,City,State\nCreek Rd,Cream St,Cottage Rd,Poughkeepsie,NY\n"
    pairs = parse_route_file("routes.csv", data.encode()).pairs
    assert pairs[0].beginning.street == "Creek Rd & Cream St"


def test_route_columns_can_sit_in_any_order():
    data = (
        b"State,Ending,Custom ID,City,Beginning,Main Road\n"
        b"NY,Old Hopewell Rd,821024,Wappinger,NY 82,All Angels Hill Rd\n"
    )
    pair = parse_route_file("routes.csv", data).pairs[0]
    beginning, ending = pair.beginning, pair.ending
    assert beginning.street == "All Angels Hill Rd & NY 82"
    assert ending.street == "All Angels Hill Rd & Old Hopewell Rd"
    assert beginning.custom_id == "821024"


def test_a_route_without_a_main_road_is_named_by_its_cross_streets_alone():
    """Half a junction is still a place; the row is not thrown away over it."""
    data = b"Main Road,Beginning,Ending,City,State\n,Cream St,Cottage Rd,Poughkeepsie,NY\n"
    pair = parse_route_file("routes.csv", data).pairs[0]
    beginning, ending = pair.beginning, pair.ending
    assert (beginning.street, ending.street) == ("Cream St", "Cottage Rd")


def test_rows_missing_an_end_are_skipped():
    """A route needs two ends. One end is a location, and belongs in that upload."""
    data = (
        b"Main Road,Beginning,Ending,City,State\n"
        b"Creek Rd,Cream St,,Poughkeepsie,NY\n"
        b"Creek Rd,,Cottage Rd,Poughkeepsie,NY\n"
        b"Creek Rd,Pendell Rd,Cottage Rd,Poughkeepsie,NY\n"
    )
    pairs = parse_route_file("routes.csv", data).pairs
    assert [pair.beginning.street for pair in pairs] == ["Creek Rd & Pendell Rd"]


def test_the_trailing_blank_rows_of_an_exported_sheet_are_ignored():
    assert len(parse_route_file("routes.csv", ROUTE_CSV + b",,,,,\n" * 40).pairs) == 2


def test_a_list_that_names_no_ends_is_not_a_route_list():
    """Reading an unheaded file positionally would build routes between places
    nobody named, so a file that doesn't say which column is which is refused."""
    with pytest.raises(ParseError, match="Beginning and Ending"):
        parse_route_file("routes.csv", b"Street,City,State\nCreek Rd,Hyde Park,NY\n")


def test_an_empty_route_file_is_not_a_route_list_either():
    with pytest.raises(ParseError, match="Beginning and Ending"):
        parse_route_file("routes.csv", b"")


def test_parse_route_file_routes_both_spreadsheet_kinds_by_extension():
    assert parse_route_file("routes.csv", ROUTE_CSV).pairs[0].beginning.city == "Hyde Park"
    assert parse_route_file("routes.xlsx", make_route_xlsx()).pairs[0].beginning.city == "Hyde Park"
    with pytest.raises(ParseError, match="route file type"):
        parse_route_file("routes.txt", ROUTE_CSV)


def test_a_route_lists_null_cells_are_empty_too():
    """A "null" end is a missing end, and a "null" id tags no route."""
    data = (
        b"Main Road,Beginning,Ending,Custom_ID,City,State\n"
        b"Creek Rd,East Dorsey Ln,NY 9G,null,Hyde Park,NY\n"
        b"Lime Kiln Rd,null,NY 52,821014,East Fishkill,NY\n"
    )
    pairs = parse_route_file("routes.csv", data).pairs
    assert [pair.beginning.street for pair in pairs] == ["Creek Rd & East Dorsey Ln"]
    assert pairs[0].beginning.custom_id == ""


# ── The standard import template (DEV-359) ──────────────────────────────────
# A location list that opens with a block of label/value rows — Region, Study
# Type, Date, Client Name, Firm Name, Email Subject, City-State — above its
# table, with blank rows between. The block is the file's metadata and only the
# table is locations. The cells below are the ticket's screenshot, the "null"
# in every empty cell of the table included.

TEMPLATE_HEADER = [
    ["Region", "Florida"],
    ["Study Type", "TMC"],
    ["Date", "09.21.2026"],
    ["Client Name", "Client"],
    ["Firm Name", "Firm"],
    ["Email Subject", "FW: 23-072 - April Court, Newnan - turning movement counts"],
    ["City-State", "Newnan, GA"],
]
TEMPLATE_TABLE = [
    ["Street", "Coordinates", "Beginning", "End", "City", "State", "Custom ID"],
    ["US Alt 27 & Bridge St", "null", "null", "null", "Newnan", "GA", "null"],
    ["US Alt 27 & April Ct", "null", "null", "null", "Newnan", "GA", "null"],
    ["US Alt 27 & I-85 SB Ramps", "null", "null", "null", "Newnan", "GA", "null"],
    ["US Alt 27 & I-85 NB Ramps", "null", "null", "null", "Newnan", "GA", "null"],
    ["US Alt 27 & SR 16", "null", "null", "null", "Newnan", "GA", "null"],
    ["Airport Rd & W Broad St", "null", "null", "null", "Newnan", "GA", "null"],
]
TEMPLATE_STREETS = [row[0] for row in TEMPLATE_TABLE[1:]]


def blank_rows(count: int) -> list[list[str]]:
    """Rows with nothing in them — rows 8 to 10 of the screenshot."""
    return [[""] * 7 for _ in range(count)]


def csv_of(rows: list[list[str]]) -> bytes:
    """These cells as a CSV, every row padded to one width as a sheet exports."""
    width = max(len(row) for row in rows)
    out = io.StringIO()
    csv.writer(out, lineterminator="\n").writerows(
        row + [""] * (width - len(row)) for row in rows
    )
    return out.getvalue().encode()


TEMPLATE_CSV = csv_of(TEMPLATE_HEADER + blank_rows(3) + TEMPLATE_TABLE)


def test_the_template_header_is_read_as_the_files_metadata():
    assert parse_location_file("newnan.csv", TEMPLATE_CSV).metadata == ImportMetadata(
        region="Florida",
        region_key="FL_SE",
        study_type="TMC",
        date="09.21.2026",
        client_name="Client",
        firm_name="Firm",
        email_subject="FW: 23-072 - April Court, Newnan - turning movement counts",
        city_state="Newnan, GA",
    )


def test_only_the_table_under_the_header_becomes_locations():
    """No location for a label, for the column headings, or for a blank row."""
    rows = parse_location_file("newnan.csv", TEMPLATE_CSV).rows
    assert [row.street for row in rows] == TEMPLATE_STREETS


def test_a_template_row_is_read_by_its_column_headings():
    row = parse_location_file("newnan.csv", TEMPLATE_CSV).rows[0]
    assert (row.street, row.city, row.state) == ("US Alt 27 & Bridge St", "Newnan", "GA")
    assert row.address == "US Alt 27 & Bridge St, Newnan, GA"


def test_null_cells_are_empty_and_leave_the_row_to_the_geocoder():
    row = parse_location_file("newnan.csv", TEMPLATE_CSV).rows[0]
    assert row.custom_id == ""
    assert (row.lat, row.lon) == (None, None)


@pytest.mark.parametrize("count", [0, 1, 3, 10])
def test_any_number_of_blank_rows_may_separate_the_header_from_the_table(count):
    parsed = parse_location_file(
        "newnan.csv", csv_of(TEMPLATE_HEADER + blank_rows(count) + TEMPLATE_TABLE)
    )
    assert [row.street for row in parsed.rows] == TEMPLATE_STREETS
    assert parsed.metadata.region_key == "FL_SE"


def test_the_template_reads_the_same_from_a_workbook():
    workbook = make_xlsx_of(TEMPLATE_HEADER + [[], [], []] + TEMPLATE_TABLE)
    assert parse_location_file("newnan.xlsx", workbook) == parse_location_file(
        "newnan.csv", TEMPLATE_CSV
    )


def test_the_tables_other_columns_still_place_and_tag_a_row():
    """Coordinates and a Custom ID, where the table has them, work as ever."""
    table = [
        TEMPLATE_TABLE[0],
        ["Main St & Broad St", "33.3807, -84.7997", "null", "null", "Newnan", "GA", "23-072-01"],
    ]
    row = parse_location_file("newnan.csv", csv_of(TEMPLATE_HEADER + table)).rows[0]
    assert (row.lat, row.lon, row.custom_id) == (33.3807, -84.7997, "23-072-01")


def test_a_row_with_only_its_street_is_still_a_location():
    table = [TEMPLATE_TABLE[0], ["Bullsboro Dr & Hwy 34", *(["null"] * 6)]]
    rows = parse_location_file("newnan.csv", csv_of(TEMPLATE_HEADER + table)).rows
    assert [(r.street, r.city, r.state, r.address) for r in rows] == [
        ("Bullsboro Dr & Hwy 34", "", "", "Bullsboro Dr & Hwy 34")
    ]


def test_a_table_row_of_nothing_but_nulls_is_no_location():
    table = [TEMPLATE_TABLE[0], ["null"] * 7, TEMPLATE_TABLE[1]]
    rows = parse_location_file("newnan.csv", csv_of(TEMPLATE_HEADER + table)).rows
    assert [row.street for row in rows] == ["US Alt 27 & Bridge St"]


def test_a_header_value_left_null_or_out_is_blank():
    """Never the word "null" or "undefined" — the browser fills a blank in with
    the filename's placeholder, or today's date for a blank Date."""
    header = [
        ["Region", "Florida"],
        ["Date", "null"],
        ["Client Name", "null"],
        ["Firm Name", ""],
        ["City-State", "undefined"],
    ]
    metadata = parse_location_file("x.csv", csv_of(header + TEMPLATE_TABLE)).metadata
    assert (metadata.date, metadata.client_name, metadata.firm_name, metadata.city_state) == (
        "", "", "", ""
    )
    assert metadata.study_type == ""  # no Study Type row at all


@pytest.mark.parametrize(
    "label,field",
    [
        ("REGION", "region"),
        ("Region:", "region"),
        ("Study type", "study_type"),
        ("Dates", "date"),
        ("Client", "client_name"),
        ("client_name", "client_name"),
        ("Firm", "firm_name"),
        ("Email subject", "email_subject"),
        ("City/State", "city_state"),
        ("City, State", "city_state"),
    ],
)
def test_a_header_label_is_read_however_it_was_written(label, field):
    metadata = parse_location_file("x.csv", csv_of([[label, "Value"]] + TEMPLATE_TABLE)).metadata
    assert getattr(metadata, field) == "Value"


def test_a_label_typed_further_across_still_reads():
    """The label is the first filled cell and the value the next one along."""
    data = csv_of([["", "Region", "", "Florida"]] + TEMPLATE_TABLE)
    assert parse_location_file("x.csv", data).metadata.region == "Florida"


def test_a_header_row_the_app_does_not_know_is_no_location():
    """A label added to the template later is neither metadata nor a pin."""
    header = TEMPLATE_HEADER + [["Project Number", "23-072"]]
    parsed = parse_location_file("x.csv", csv_of(header + blank_rows(2) + TEMPLATE_TABLE))
    assert [row.street for row in parsed.rows] == TEMPLATE_STREETS
    assert parsed.metadata.region == "Florida"


@pytest.mark.parametrize(
    "data,expected",
    [
        # A list whose first column is the region it belongs to...
        (b"Region,Street,City,State\nFL,Main St,Newnan,GA\n", ("Main St", "Newnan", "GA")),
        # ...or the date it is counted on...
        (b'Date,Location,Coordinates\n09.21.2026,Main St,"33.38, -84.79"\n', ("Main St", "", "")),
        # ...and a two-column one whose second heading is where the place is.
        (b"Region,Location\nFL,Main St & Broad St\n", ("Main St & Broad St", "", "")),
    ],
)
def test_a_plain_list_headed_with_a_labels_word_is_still_a_plain_list(data, expected):
    """A header row that happens to open with "Region" or "Date" is a header
    row, not the template's header block — the list reads as it always did."""
    parsed = parse_location_file("x.csv", data)
    assert parsed.metadata is None
    assert [(r.street, r.city, r.state) for r in parsed.rows] == [expected]


def test_a_row_between_the_header_and_the_table_that_names_one_heading_is_skipped():
    """Only a row of headings starts the table; a note that says "City" does not."""
    header = TEMPLATE_HEADER + [["Counts by", "City"]]
    parsed = parse_location_file("x.csv", csv_of(header + blank_rows(1) + TEMPLATE_TABLE))
    assert [row.street for row in parsed.rows] == TEMPLATE_STREETS
    assert parsed.metadata.region == "Florida"


def test_a_header_block_over_a_list_with_no_headings():
    """The block is the labelled rows it opens with; the rest reads as ever."""
    parsed = parse_location_file("x.csv", csv_of([["Region", "Florida"], ["1st Ave", "Queens", "NY"]]))
    assert parsed.metadata.region_key == "FL_SE"
    assert [(r.street, r.city, r.state) for r in parsed.rows] == [("1st Ave", "Queens", "NY")]


def test_a_plain_location_list_has_no_metadata():
    parsed = parse_location_file("x.csv", b"Street,City,State\nMain St,Austin,TX\n")
    assert parsed.metadata is None
    assert [row.street for row in parsed.rows] == ["Main St"]


def test_a_plain_list_with_no_headings_has_no_metadata_either():
    parsed = parse_location_file("x.csv", b"1st Ave,Queens,NY\n2nd Ave,Queens,NY\n")
    assert parsed.metadata is None
    assert [row.street for row in parsed.rows] == ["1st Ave", "2nd Ave"]


def test_a_null_custom_id_in_a_plain_list_tags_nothing():
    data = b"Street,City,State,Custom ID\nMain St,Austin,TX,null\nOak St,Austin,TX,NULL\n"
    assert [row.custom_id for row in parse_csv_bytes(data)] == ["", ""]


def region_key_for(written: str) -> str:
    """The region a template headed "Region | <written>" is matched to."""
    data = csv_of([["Region", written]] + TEMPLATE_TABLE)
    return parse_location_file("x.csv", data).metadata.region_key


# The client's field mapping, row for row: their name for the region on the
# left, the app's on the right, and blank where the app has no such region.
CLIENT_REGION_MAPPING = [
    ("Florida", "FL_SE"),
    ("Southeast", "FL_SE"),
    ("Northeast", "NE_MIDATL"),
    ("South Central", "SOUTH_CENTRAL"),
    ("NoCal", "NOCAL"),
    ("SoCal", "SOCAL"),
    ("Midwest", ""),
    ("NYC", ""),
    ("NYS", ""),
    ("Mid-Atlantic", "NE_MIDATL"),
    ("Nationwide", ""),
]


@pytest.mark.parametrize("written,key", CLIENT_REGION_MAPPING)
def test_the_region_follows_the_clients_field_mapping(written, key):
    assert region_key_for(written) == key


def test_the_mapping_the_app_holds_is_the_clients_own():
    """Every name the constants list is one the client's table maps the same way."""
    mapped = {written: key for written, key in CLIENT_REGION_MAPPING if key}
    assert TEMPLATE_REGION_NAMES == mapped


@pytest.mark.parametrize(
    "written,key",
    [
        # However the name was typed...
        ("FLORIDA", "FL_SE"),
        (" florida ", "FL_SE"),
        ("Mid Atlantic", "NE_MIDATL"),
        ("South-Central", "SOUTH_CENTRAL"),
        # ...and the name the Region picker itself shows.
        ("FL & SE", "FL_SE"),
        ("FL and SE", "FL_SE"),
        ("NE & Mid Atlantic", "NE_MIDATL"),
    ],
)
def test_a_mapped_name_is_matched_however_it_was_typed(written, key):
    assert region_key_for(written) == key


@pytest.mark.parametrize(
    "written",
    # Other names: nothing the client listed, so nothing is guessed — not a
    # state, not an abbreviation, not the app's own internal key.
    ["Georgia", "FL", "SE", "NE", "Northern California", "FL_SE", "Florida Region"],
)
def test_any_other_region_is_left_blank(written):
    assert region_key_for(written) == ""


@pytest.mark.parametrize("written,kept", [("Midwest", "Midwest"), ("null", ""), ("", "")])
def test_a_blank_region_keeps_what_the_file_said(written, kept):
    """The file's own word comes back as it was, for the import to tell the
    analyst why the Region was left for them — only a "null" is dropped."""
    data = csv_of([["Region", written], ["Date", "09.21.2026"]] + TEMPLATE_TABLE)
    metadata = parse_location_file("x.csv", data).metadata
    assert (metadata.region, metadata.region_key) == (kept, "")


# The same template with a route in it — the user's second screenshot: its
# first row also has a Beginning and an End, the junctions either side of a
# stretch of US Alt 27, and the rest are TMC locations with neither.
ROUTE_TEMPLATE_TABLE = [
    TEMPLATE_TABLE[0],
    ["US Alt 27 & Bridge St", "null", "US Alt 27 & Bridge St", "US Alt 27 & April Ct",
     "Newnan", "GA", "null"],
    *TEMPLATE_TABLE[2:],
]


def test_the_template_imports_as_a_route_list_past_its_header():
    workbook = make_xlsx_of(TEMPLATE_HEADER + [[], [], []] + ROUTE_TEMPLATE_TABLE)
    parsed = parse_route_file("newnan.xlsx", workbook)
    assert parsed.metadata == parse_location_file("newnan.csv", TEMPLATE_CSV).metadata
    # Only the row with both ends is a route; the TMC rows are not.
    assert [(p.beginning.street, p.ending.street) for p in parsed.pairs] == [
        ("US Alt 27 & Bridge St", "US Alt 27 & April Ct")
    ]


def test_a_template_routes_ends_are_the_junctions_it_names():
    """Not put on the Street again: that is the row's label, and each end is a
    whole junction already."""
    pair = parse_route_file("newnan.csv", csv_of(TEMPLATE_HEADER + ROUTE_TEMPLATE_TABLE)).pairs[0]
    assert pair.beginning.address == "US Alt 27 & Bridge St, Newnan, GA"
    assert pair.ending.address == "US Alt 27 & April Ct, Newnan, GA"
    assert pair.beginning.custom_id == pair.ending.custom_id == ""  # "null"


def test_a_template_with_no_route_rows_has_no_routes():
    parsed = parse_route_file("newnan.csv", TEMPLATE_CSV)
    assert parsed.pairs == []
    assert parsed.metadata.region == "Florida"


def test_a_plain_route_list_has_no_metadata():
    assert parse_route_file("routes.csv", ROUTE_CSV).metadata is None


@pytest.mark.parametrize(
    "beginning,end",
    [
        # A cross street alone goes on the road, as it always has...
        ("NY 9G", "Creek Rd & NY 9G"),
        # ...and one that names its junction already is that junction.
        ("Creek Rd & NY 9G", "Creek Rd & NY 9G"),
        ("Creek Rd @ NY 9G", "Creek Rd @ NY 9G"),
    ],
)
def test_an_end_that_names_its_junction_is_not_put_on_the_road_again(beginning, end):
    data = f"Main Road,Beginning,Ending,City,State\nCreek Rd,{beginning},Cream St,Hyde Park,NY\n"
    assert parse_route_file("routes.csv", data.encode()).pairs[0].beginning.street == end


@pytest.mark.parametrize(
    "stored,read",
    [
        (46286, "09.21.2026"),
        (46286.5, "09.21.2026"),  # a date with a time of day
        ("09.21.2026", "09.21.2026"),
        ("9/21/2026", "9/21/2026"),
        # Numbers, but no day count a job could fall on: left as they are.
        (20260921, "20260921"),
        ("092126", "092126"),
    ],
)
def test_a_date_excel_kept_as_a_number_reads_as_the_date(stored, read):
    workbook = make_xlsx_of([["Date", stored]] + TEMPLATE_TABLE)
    assert parse_location_file("x.xlsx", workbook).metadata.date == read


# ── Icons placed in Google Earth Pro ────────────────────────────────────────
# None of the files below came from the app: they are what Google Earth writes
# when somebody picks an icon out of its own Icon picker. Reading them back as
# icons is what stops a client's annotated map arriving here as a field of
# unclassified pushpins.

ICON_STYLE = (
    '<Style id="s"><IconStyle><color>{color}</color><scale>1.1</scale>'
    "<Icon><href>{href}</href></Icon></IconStyle></Style>"
)
ICON_PLACEMARK = (
    "<Placemark><name>{name}</name><styleUrl>#s</styleUrl>"
    "<Point><coordinates>-73.5,40.5,0</coordinates></Point></Placemark>"
)


def _earth_icon_kml(href, color="ffffffff", name="Parking"):
    return KML_TEMPLATE.format(
        body=ICON_STYLE.format(color=color, href=href)
        + ICON_PLACEMARK.format(name=name)
    )


def test_a_stock_icon_placed_in_google_earth_comes_in_as_an_icon():
    body = _earth_icon_kml("http://maps.google.com/mapfiles/kml/shapes/parking_lot.png")
    pins, _polygons, _paths, _cameras, icons, skipped = parse_kml_text(body)
    assert skipped == 0
    assert pins == []
    assert [(i.name, i.shape, i.color) for i in icons] == [("Parking", "parking", "wht")]
    assert (icons[0].lat, icons[0].lon) == (40.5, -73.5)


def test_an_icons_color_is_read_off_the_style_that_tints_it():
    body = _earth_icon_kml(
        "http://maps.google.com/mapfiles/kml/shapes/man.png", color="ff0000ff"
    )
    _pins, _polygons, _paths, _cameras, icons, _skipped = parse_kml_text(body)
    assert (icons[0].shape, icons[0].color) == ("man", "red")


def test_an_icon_served_over_https_is_the_same_icon():
    """The app draws https and the export writes http; a file may hold either."""
    body = _earth_icon_kml("https://maps.google.com/mapfiles/kml/shapes/man.png")
    _pins, _polygons, _paths, _cameras, icons, _skipped = parse_kml_text(body)
    assert icons[0].shape == "man"


def test_a_color_google_earth_mixed_by_hand_falls_back_to_leaving_it_alone():
    """White is the one value that shows the artwork as its designer drew it."""
    body = _earth_icon_kml(
        "http://maps.google.com/mapfiles/kml/shapes/man.png", color="ff123456"
    )
    _pins, _polygons, _paths, _cameras, icons, _skipped = parse_kml_text(body)
    assert icons[0].color == "wht"


def test_the_movie_camera_is_still_a_camera_and_not_an_icon():
    """It is one of Google Earth's shapes too — cameras are the closer read."""
    body = _earth_icon_kml("http://maps.google.com/mapfiles/kml/shapes/movies.png")
    _pins, _polygons, _paths, cameras, icons, _skipped = parse_kml_text(body)
    assert len(cameras) == 1
    assert icons == []


def test_a_pushpin_is_still_a_pin_and_not_an_icon():
    """The pushpins are a client's study locations, not their annotations."""
    body = _earth_icon_kml("http://maps.google.com/mapfiles/kml/pushpin/red-pushpin.png")
    pins, _polygons, _paths, _cameras, icons, _skipped = parse_kml_text(body)
    assert icons == []
    assert len(pins) == 1
    assert pins[0].type == "SOURCE"
    assert pins[0].source_color_key == "red"


def test_an_icon_keeps_the_folder_it_was_filed_in():
    inner = ICON_STYLE.format(
        color="ffffffff", href="http://maps.google.com/mapfiles/kml/shapes/man.png"
    ) + "<Folder><name>Field notes</name>" + ICON_PLACEMARK.format(name="Flagger") + "</Folder>"
    _pins, _polygons, _paths, _cameras, icons, _skipped = parse_kml_text(
        KML_TEMPLATE.format(body=inner)
    )
    assert icons[0].source_folder == ["Field notes"]


def test_an_icon_style_reached_through_a_stylemap_is_still_read():
    """Google Earth writes a normal/highlight pair far more often than a Style."""
    body = (
        ICON_STYLE.format(
            color="ff00ff00", href="http://maps.google.com/mapfiles/kml/shapes/man.png"
        )
        + '<StyleMap id="m"><Pair><key>normal</key><styleUrl>#s</styleUrl></Pair>'
        "</StyleMap>"
        "<Placemark><name>Flagger</name><styleUrl>#m</styleUrl>"
        "<Point><coordinates>-73.5,40.5,0</coordinates></Point></Placemark>"
    )
    _pins, _polygons, _paths, _cameras, icons, _skipped = parse_kml_text(
        KML_TEMPLATE.format(body=body)
    )
    assert [(i.shape, i.color) for i in icons] == [("man", "grn")]
