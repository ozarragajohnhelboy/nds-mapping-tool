import io
import zipfile

import pytest

from app.kml_io import ParseError, parse_csv_bytes, parse_kml_text, parse_upload, parse_xlsx_bytes

KML_TEMPLATE = """<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>{body}</Document></kml>"""


def test_parse_sample_kmz_yields_11_source_pins_and_2_cameras(sample_input_kmz):
    """The sample is a real client file: 13 points, two of them cameras.

    Those two wear Google Earth's stock camera icon, which is the client saying
    what they are, so they come in as cameras rather than as pins for an analyst
    to classify.
    """
    pins, _polygons, _paths, cameras, skipped = parse_upload("sample_input.kmz", sample_input_kmz)
    assert len(pins) == 11
    assert skipped == 0
    assert all(p.type == "SOURCE" for p in pins)
    assert all(p.persons == 1 and not p.speed_request for p in pins)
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
    pins, polygons, _paths, _cameras, skipped = parse_kml_text(KML_TEMPLATE.format(body=body))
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
    _pins, polygons, _paths, _cameras, _skipped = parse_kml_text(KML_TEMPLATE.format(body=body))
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
    _pins, _polygons, paths, _cameras, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert [p.color for p in paths] == ["ylw"]


def test_an_inline_line_style_is_read_the_same_as_a_shared_one():
    style = "<Style><LineStyle><color>7fad448e</color></LineStyle></Style>"
    body = LINE_BODY.format(style=style)
    _pins, _polygons, paths, _cameras, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
    # Alpha is ignored: a half-transparent purple is still purple.
    assert [p.color for p in paths] == ["purple"]


def test_a_style_map_carries_a_line_color_the_way_it_carries_an_icon():
    body = (
        '<Style id="normalLine"><LineStyle><color>ff0000ff</color></LineStyle></Style>'
        '<StyleMap id="lineMap"><Pair><key>normal</key><styleUrl>#normalLine</styleUrl></Pair>'
        "</StyleMap>" + LINE_BODY.format(style="<styleUrl>#lineMap</styleUrl>")
    )
    _pins, _polygons, paths, _cameras, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert [p.color for p in paths] == ["red"]


def test_a_line_in_a_color_the_palette_has_no_name_for_arrives_green():
    body = LINE_BODY.format(style="<Style><LineStyle><color>ffe07f3f</color></LineStyle></Style>")
    _pins, _polygons, paths, _cameras, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert [p.color for p in paths] == ["grn"]


def test_a_line_with_no_style_at_all_arrives_green():
    _pins, _polygons, paths, _cameras, _ = parse_kml_text(
        KML_TEMPLATE.format(body=LINE_BODY.format(style=""))
    )
    assert [p.color for p in paths] == ["grn"]


def test_nameless_placemark_defaults_to_pin():
    body = "<Placemark><Point><coordinates>-73.9,40.6</coordinates></Point></Placemark>"
    pins, _polygons, _paths, _cameras, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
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

    pins, _polygons, _paths, _cameras, skipped = parse_kml_text(KML_TEMPLATE.format(body=body))

    assert skipped == 0
    assert [pin.type for pin in pins] == ["TMC", "ATR", "OTHER"]
    assert pins[0].label == "RED"
    assert pins[0].tmc_duration == "21"
    assert pins[0].persons == 3
    assert pins[1].speed_request is False
    assert pins[2].label == "DWY"
    assert pins[2].other_suffix == "212"
    assert pins[2].other_color_key == "purple"


def test_unrecognized_external_kml_arrives_unclassified():
    body = (
        '<Placemark><name>ATR-999</name><styleUrl>#some-red-style</styleUrl>'
        '<Point><coordinates>-73.9,40.6,0</coordinates></Point></Placemark>'
    )
    pins, _polygons, _paths, _cameras, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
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
    pins, _polygons, _paths, _cameras, skipped = parse_kml_text(CLIENT_KML)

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
    pins, _polygons, _paths, _cameras, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert pins[0].source_folder == ["Counts due 7/9/26"]


def test_unnamed_folder_does_not_borrow_a_placemark_name():
    body = (
        "<Folder><Placemark><name>A</name>"
        "<Point><coordinates>-73.9,40.6,0</coordinates></Point></Placemark></Folder>"
    )
    pins, _polygons, _paths, _cameras, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert pins[0].source_folder == []


def test_malformed_coordinates_are_skipped_and_counted():
    body = (
        "<Placemark><Point><coordinates>not,numbers</coordinates></Point></Placemark>"
        "<Placemark><Point><coordinates>-73.9,40.6,0</coordinates></Point></Placemark>"
    )
    pins, _polygons, _paths, _cameras, skipped = parse_kml_text(KML_TEMPLATE.format(body=body))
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
