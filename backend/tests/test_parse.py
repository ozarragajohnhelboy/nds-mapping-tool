import pytest

from app.kml_io import ParseError, parse_csv_bytes, parse_kml_text, parse_upload

KML_TEMPLATE = """<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>{body}</Document></kml>"""


def test_parse_sample_kmz_yields_13_default_tmc_pins(sample_input_kmz):
    pins, _polygons, skipped = parse_upload("sample_input.kmz", sample_input_kmz)
    assert len(pins) == 13
    assert skipped == 0
    assert all(p.type == "TMC" for p in pins)
    assert all(p.persons == 1 and not p.speed_request for p in pins)
    assert pins[0].orig_name == "TMC-001"  # names survive as origName only


def test_polygon_placemarks_become_display_overlays_not_pins():
    body = (
        "<Placemark><name>Pin A</name><Point><coordinates>-73.9,40.6,0</coordinates>"
        "</Point></Placemark>"
        "<Placemark><name>Untitled Polygon</name><Polygon><outerBoundaryIs><LinearRing>"
        "<coordinates>-73.9,40.6,0 -73.8,40.6,0 -73.8,40.5,0 -73.9,40.6,0</coordinates>"
        "</LinearRing></outerBoundaryIs></Polygon></Placemark>"
    )
    pins, polygons, skipped = parse_kml_text(KML_TEMPLATE.format(body=body))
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
    _pins, polygons, _skipped = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert polygons == []


def test_nameless_placemark_defaults_to_pin():
    body = "<Placemark><Point><coordinates>-73.9,40.6</coordinates></Point></Placemark>"
    pins, _polygons, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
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

    pins, _polygons, skipped = parse_kml_text(KML_TEMPLATE.format(body=body))

    assert skipped == 0
    assert [pin.type for pin in pins] == ["TMC", "ATR", "OTHER"]
    assert pins[0].label == "RED"
    assert pins[0].tmc_duration == "21"
    assert pins[0].persons == 3
    assert pins[1].speed_request is False
    assert pins[2].label == "DWY"
    assert pins[2].other_suffix == "212"
    assert pins[2].other_color_key == "purple"


def test_unrecognized_external_kml_still_defaults_to_tmc():
    body = (
        '<Placemark><name>ATR-999</name><styleUrl>#some-red-style</styleUrl>'
        '<Point><coordinates>-73.9,40.6,0</coordinates></Point></Placemark>'
    )
    pins, _polygons, _ = parse_kml_text(KML_TEMPLATE.format(body=body))
    assert pins[0].type == "TMC"


def test_malformed_coordinates_are_skipped_and_counted():
    body = (
        "<Placemark><Point><coordinates>not,numbers</coordinates></Point></Placemark>"
        "<Placemark><Point><coordinates>-73.9,40.6,0</coordinates></Point></Placemark>"
    )
    pins, _polygons, skipped = parse_kml_text(KML_TEMPLATE.format(body=body))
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
