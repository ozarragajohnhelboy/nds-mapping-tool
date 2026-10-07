"""The export's arrangement, as the Places panel has to draw it.

What an analyst sees in Places is what a client opens in Google Earth: the
panel is built from the same rules this module writes the file by. The rules
live twice — here, and in frontend/src/arrangement.ts — so one document,
tests/data/arrangement.json, is run through both, and each side is checked
against tests/data/arrangement_expected.json. Change a rule on one side and
the other side's test is what says so.
"""
import json
from pathlib import Path
from xml.etree.ElementTree import fromstring

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app import ntlm_sso, routes
from app.config import get_settings
from app.kml_io import parse_kml_text
from app.kmz_builder import build_kml
from app.main import create_app
from app.models import (
    ArrangedFolderRef,
    ExportCamera,
    ExportIcon,
    ExportNode,
    ExportPath,
    ExportPin,
    ExportPolygon,
    GenerateRequest,
    LatLon,
    MapCamera,
    MapPath,
    MapPolygon,
    Pin,
)

from conftest import TEST_JWT_SECRET, auth_header

DATA = Path(__file__).with_name("data")


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def kml_tree(kml: str) -> list:
    """The document as a tree of folders and placemark names, in order — the
    same shape arrangement_expected.json is written in, and the same shape
    the frontend test reduces the Places tree to."""
    root = fromstring(kml)
    document = next(el for el in root if _local(el.tag) == "Document")

    def name_of(el) -> str:
        return next((c.text or "" for c in el if _local(c.tag) == "name"), "")

    def walk(container) -> list:
        out = []
        for child in container:
            tag = _local(child.tag)
            if tag == "Folder":
                out.append({"folder": name_of(child), "children": walk(child)})
            elif tag == "Placemark":
                out.append({"placemark": name_of(child)})
        return out

    return walk(document)


def fixture_request() -> GenerateRequest:
    raw = json.loads((DATA / "arrangement.json").read_text(encoding="utf-8"))
    raw.pop("_comment", None)
    return GenerateRequest.model_validate(raw)


def test_the_fixture_document_is_arranged_as_the_panel_draws_it():
    request = fixture_request()
    kml = build_kml(
        request.pins,
        request.polygons,
        request.cameras,
        request.paths,
        request.icons,
        request.nodes,
        request.study_folders,
    )
    expected = json.loads((DATA / "arrangement_expected.json").read_text(encoding="utf-8"))
    assert kml_tree(kml) == expected


def test_placemark_ids_are_numbered_over_the_whole_document_not_per_folder():
    """A pin is tmc-pin-004 wherever its folder falls: the ids are given out
    in list order before anything is filed."""
    request = fixture_request()
    kml = build_kml(
        request.pins,
        request.polygons,
        request.cameras,
        request.paths,
        request.icons,
        request.nodes,
        request.study_folders,
    )
    assert '<Placemark id="tmc-pin-001"><name>TMC-001</name>' in kml
    assert '<Placemark id="tmc-pin-002"><name>TMC-002</name>' in kml
    assert '<Placemark id="tmc-pin-003"><name>Main &amp; 3rd</name>' in kml
    assert '<Placemark id="atr-pin-003"><name>ATR-003</name>' in kml


def test_a_folder_is_written_even_when_it_holds_nothing():
    """An empty folder in the panel is an empty folder in the file — Google
    Earth shows it, and the analyst put it there."""
    kml = build_kml([], nodes=[ExportNode(key="a", name="Site A")])
    assert kml_tree(kml) == [{"folder": "Site A", "children": []}]


def test_folders_nest_as_the_nodes_say_in_the_order_given():
    nodes = [
        ExportNode(key="a", name="Site A"),
        ExportNode(key="b", name="Site B"),
        ExportNode(key="n", name="North", parent="a"),
    ]
    pins = [
        ExportPin(lat=40.6, lon=-73.9, type="TMC", container="n"),
        ExportPin(lat=40.7, lon=-73.8, type="TMC", container="b"),
        ExportPin(lat=40.8, lon=-73.7, type="TMC", container=""),
    ]
    assert kml_tree(build_kml(pins, nodes=nodes)) == [
        # The document's own work first, then the folders.
        {"folder": "TMC", "children": [{"placemark": "TMC-003"}]},
        {
            "folder": "Site A",
            "children": [
                {"folder": "North", "children": [{"folder": "TMC", "children": [{"placemark": "TMC-001"}]}]},
            ],
        },
        {"folder": "Site B", "children": [{"folder": "TMC", "children": [{"placemark": "TMC-002"}]}]},
    ]


def test_a_folder_made_inside_a_folder_of_the_arrangement_is_written_in_it():
    """New folder on a file's ATR in the Places panel: the file's ATR folder
    holds it, after its pins, and the same for a trailing folder. One made in
    a folder the file no longer has — no TMC pins left in it — is written with
    the file's own folders rather than lost."""
    nodes = [
        ExportNode(key="f", name="routes.xlsx"),
        ExportNode(key="in", name="In ATR", parent="f", within=ArrangedFolderRef(role="type", path=["ATR"])),
        ExportNode(
            key="poly", name="In Polygons", parent="f", within=ArrangedFolderRef(role="trailing", path=["Polygons"])
        ),
        ExportNode(key="gone", name="In TMC", parent="f", within=ArrangedFolderRef(role="type", path=["TMC"])),
        ExportNode(key="plain", name="Beside", parent="f"),
    ]
    pins = [
        ExportPin(lat=40.6, lon=-73.9, type="ATR", container="f"),
        ExportPin(lat=40.7, lon=-73.8, type="ATR", container="in"),
    ]
    loose = ExportPolygon(name="Loose", container="f", ring=[LatLon(lat=1, lon=1)] * 3)
    assert kml_tree(build_kml(pins, [loose], nodes=nodes)) == [
        {
            "folder": "routes.xlsx",
            "children": [
                {
                    "folder": "ATR",
                    "children": [
                        {"placemark": "ATR-001"},
                        {"folder": "In ATR", "children": [{"folder": "ATR", "children": [{"placemark": "ATR-002"}]}]},
                    ],
                },
                {"folder": "Polygons", "children": [{"placemark": "Loose"}, {"folder": "In Polygons", "children": []}]},
                {"folder": "In TMC", "children": []},
                {"folder": "Beside", "children": []},
            ],
        },
    ]


def test_what_pairs_with_a_pin_follows_it_into_the_pins_folder():
    """The pairing reaches across the whole document: an area filed in one
    folder is written under the pin it encloses in another, and a camera goes
    to its pin wherever that is — the way an area drawn with nothing picked
    (at the top of Temporary Places) belongs with the uploaded pin inside the
    file's row. Only what pairs with nothing stays where it was filed."""
    nodes = [ExportNode(key="a", name="Site A")]
    pin = ExportPin(lat=40.6, lon=-73.9, type="ATR", container="a")
    around = ExportPolygon(
        name="Around",
        container="",
        ring=[
            LatLon(lat=40.599, lon=-73.901),
            LatLon(lat=40.601, lon=-73.901),
            LatLon(lat=40.601, lon=-73.899),
            LatLon(lat=40.599, lon=-73.899),
        ],
    )
    camera = ExportCamera(name="CAM-001", lat=40.6001, lon=-73.9001, container="")
    elsewhere = ExportPolygon(name="Elsewhere", container="", ring=[LatLon(lat=1, lon=1)] * 3)
    assert kml_tree(build_kml([pin], [around, elsewhere], [camera], nodes=nodes)) == [
        {"folder": "Polygons", "children": [{"placemark": "Elsewhere"}]},
        {
            "folder": "Site A",
            "children": [
                {
                    "folder": "ATR",
                    "children": [
                        {"placemark": "ATR-001"},
                        {"placemark": "Around"},
                        {"placemark": "CAM-001"},
                    ],
                },
            ],
        },
    ]


def test_what_the_analyst_filed_by_hand_stays_in_its_folder():
    """A drag into a folder is the one arrangement the rules do not overrule:
    a placed camera pairs only with pins in its own folder, and stays in
    that folder's Cameras when none carries its number."""
    nodes = [ExportNode(key="f", name="client.kmz")]
    outside = ExportPin(lat=40.6, lon=-73.9, type="ATR", container="", name_override="ATR-001")
    inside = ExportPin(lat=40.7, lon=-73.8, type="TMC", container="f", name_override="TMC-001")
    dragged = ExportCamera(name="CAM-001", lat=40.6001, lon=-73.9001, container="f", placed=True)
    loose = ExportCamera(name="CAM-002", lat=40.6002, lon=-73.9002, container="f", placed=True)
    tree = kml_tree(build_kml([outside, inside], None, [dragged, loose], nodes=nodes))
    assert tree == [
        {"folder": "ATR", "children": [{"placemark": "ATR-001"}]},
        {
            "folder": "client.kmz",
            "children": [
                # The file's own pin of that number claims it — not ATR-001
                # outside, though it is nearer.
                {"folder": "TMC", "children": [{"placemark": "TMC-001"}, {"placemark": "CAM-001"}]},
                {"folder": "Cameras", "children": [{"placemark": "CAM-002"}]},
            ],
        },
    ]
    # The same camera not placed goes to the nearest pin of its number, wherever that is.
    free = ExportCamera(name="CAM-001", lat=40.6001, lon=-73.9001, container="f")
    assert kml_tree(build_kml([outside, inside], None, [free], nodes=nodes)) == [
        {"folder": "ATR", "children": [{"placemark": "ATR-001"}, {"placemark": "CAM-001"}]},
        {"folder": "client.kmz", "children": [{"folder": "TMC", "children": [{"placemark": "TMC-001"}]}]},
    ]


def test_plain_models_without_a_tree_are_the_whole_document_at_top_level():
    """The shape every export had before the tree: no nodes, nothing filed,
    everything arranged at the top of the document."""
    kml = build_kml([Pin(lat=40.6, lon=-73.9, type="TMC")])
    assert kml_tree(kml) == [{"folder": "TMC", "children": [{"placemark": "TMC-001"}]}]


def test_an_unticked_row_is_written_unticked_and_a_ticked_one_says_nothing():
    """Visible is KML's default, so only the hidden rows are marked — and they
    are still in the file: hiding is a way of looking, not of editing."""
    pins = [
        ExportPin(lat=40.6, lon=-73.9, type="TMC", visible=False),
        ExportPin(lat=40.7, lon=-73.8, type="TMC"),
    ]
    polygons = [ExportPolygon(name="Hidden area", ring=[LatLon(lat=1, lon=1)] * 3, visible=False)]
    paths = [ExportPath(name="Hidden line", points=[LatLon(lat=1, lon=1)] * 2, visible=False)]
    cameras = [ExportCamera(name="CAM-007", lat=40.9, lon=-73.5, visible=False)]
    icons = [ExportIcon(name="Hidden icon", lat=40.9, lon=-73.4, visible=False)]
    kml = build_kml(pins, polygons, cameras, paths, icons)
    assert "<name>TMC-001</name><visibility>0</visibility>" in kml
    assert "<name>TMC-002</name><styleUrl>" in kml
    assert "<name>Hidden area</name><visibility>0</visibility>" in kml
    assert "<name>Hidden line</name><visibility>0</visibility>" in kml
    assert "<name>CAM-007</name><visibility>0</visibility>" in kml
    assert "<name>Hidden icon</name><visibility>0</visibility>" in kml
    assert kml.count("<visibility>0</visibility>") == 5


def test_the_checkbox_is_not_baked_into_the_pins_metadata():
    """The <visibility> element is the one place the checkbox lives, so a file
    somebody ticked in Google Earth reads back the way they left it rather
    than the way it was exported."""
    kml = build_kml([ExportPin(lat=40.6, lon=-73.9, type="TMC", visible=False, container="")])
    metadata = kml[kml.index("<value>") : kml.index("</value>")]
    assert "visible" not in metadata
    assert "container" not in metadata


def test_visibility_round_trips_through_the_parser():
    pins = [
        ExportPin(lat=40.6, lon=-73.9, type="TMC", visible=False),
        ExportPin(lat=40.7, lon=-73.8, type="TMC"),
    ]
    polygons = [
        ExportPolygon(
            name="Hidden area",
            visible=False,
            ring=[LatLon(lat=1, lon=1), LatLon(lat=1, lon=2), LatLon(lat=2, lon=2)],
        )
    ]
    paths = [ExportPath(name="Hidden line", visible=False, points=[LatLon(lat=1, lon=1), LatLon(lat=1, lon=2)])]
    cameras = [ExportCamera(name="CAM-007", lat=40.9, lon=-73.5, visible=False)]
    icons = [ExportIcon(name="Hidden icon", lat=40.9, lon=-73.4, visible=False)]
    parsed = parse_kml_text(build_kml(pins, polygons, cameras, paths, icons))
    assert [p.visible for p in parsed.pins] == [False, True]
    assert [p.visible for p in parsed.polygons] == [False]
    assert [p.visible for p in parsed.paths] == [False]
    assert [c.visible for c in parsed.cameras] == [False]
    assert [i.visible for i in parsed.icons] == [False]


def test_a_placemark_in_an_unticked_folder_is_unticked_whatever_it_says():
    """Google Earth's own rule: an unticked folder hides everything under it."""
    kml = (
        '<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2">'
        "<Document>"
        "<Folder><name>Off</name><visibility>0</visibility>"
        "<Placemark><name>A</name><Point><coordinates>-73.9,40.6,0</coordinates></Point></Placemark>"
        "<Folder><name>Deeper</name><visibility>1</visibility>"
        "<Placemark><name>B</name><visibility>1</visibility>"
        "<Point><coordinates>-73.8,40.7,0</coordinates></Point></Placemark>"
        "</Folder></Folder>"
        "<Placemark><name>C</name><visibility>0</visibility>"
        "<Point><coordinates>-73.7,40.8,0</coordinates></Point></Placemark>"
        "<Placemark><name>D</name><Point><coordinates>-73.6,40.9,0</coordinates></Point></Placemark>"
        "</Document></kml>"
    )
    parsed = parse_kml_text(kml)
    assert [(p.orig_name, p.visible) for p in parsed.pins] == [
        ("A", False),
        ("B", False),
        ("C", False),
        ("D", True),
    ]


def test_a_file_with_no_visibility_at_all_opens_ticked():
    kml = (
        '<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2">'
        "<Document><Placemark><name>A</name><Point><coordinates>-73.9,40.6,0</coordinates>"
        "</Point></Placemark></Document></kml>"
    )
    assert parse_kml_text(kml).pins[0].visible is True


@pytest.mark.parametrize(
    "nodes, items, message",
    [
        (
            [{"key": "a", "name": "A"}, {"key": "a", "name": "A again"}],
            {},
            "Duplicate export node",
        ),
        ([{"key": "a", "name": "A", "parent": "gone"}], {}, "unknown parent"),
        (
            [{"key": "a", "name": "A", "parent": "b"}, {"key": "b", "name": "B", "parent": "a"}],
            {},
            "inside itself",
        ),
        ([{"key": "a", "name": "A"}], {"pins": [{"lat": 1, "lon": 1, "container": "gone"}]}, "unknown export node"),
    ],
)
def test_a_tree_that_does_not_hold_together_is_refused(nodes, items, message):
    with pytest.raises(ValidationError, match=message):
        GenerateRequest.model_validate({"pins": [], **items, "nodes": nodes})


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("USAGE_LOG_PATH", str(tmp_path / "usage.jsonl"))
    monkeypatch.setenv("JWT_SECRET", TEST_JWT_SECRET)
    monkeypatch.setattr(ntlm_sso, "resolve_created_by_display_name", lambda _user: None)
    # The download is logged to the database, which these tests do not have.
    monkeypatch.setattr(routes, "record_file_activity", lambda **record: None)
    get_settings.cache_clear()
    yield TestClient(create_app(), headers=auth_header(username="nds-26013"))
    get_settings.cache_clear()


def test_generate_writes_the_tree_it_is_sent(client):
    raw = json.loads((DATA / "arrangement.json").read_text(encoding="utf-8"))
    raw.pop("_comment", None)
    response = client.post(
        "/api/generate", json={**raw, "region": "NOCAL", "fileName": "tree", "exportFormat": "kml"}
    )
    assert response.status_code == 200, response.text
    expected = json.loads((DATA / "arrangement_expected.json").read_text(encoding="utf-8"))
    assert kml_tree(response.text) == expected


def test_generate_refuses_an_item_filed_nowhere_that_exists(client):
    response = client.post(
        "/api/generate",
        json={
            "pins": [{"lat": 40.6, "lon": -73.9, "container": "nowhere"}],
            "nodes": [],
            "region": "NOCAL",
        },
    )
    assert response.status_code == 422


def test_a_request_from_before_the_tree_still_exports(client):
    """No nodes and no containers: everything at the top of the document."""
    response = client.post(
        "/api/generate",
        json={"pins": [{"lat": 40.6, "lon": -73.9, "type": "TMC"}], "region": "NOCAL", "exportFormat": "kml"},
    )
    assert response.status_code == 200
    assert kml_tree(response.text) == [{"folder": "TMC", "children": [{"placemark": "TMC-001"}]}]

@pytest.mark.parametrize("kind", ["pins", "polygons", "paths", "cameras", "icons"])
def test_manual_item_placement_overrides_pairing_and_default_folders(kind):
    payload = {
        "nodes": [{"key": "file", "name": "test coordinates.csv"}],
        "pins": [{"lat": 1, "lon": 2, "type": "ATR", "container": "file"}],
        "polygons": [{"name": "Area", "ring": [
            {"lat": 0, "lon": 1}, {"lat": 0, "lon": 3},
            {"lat": 2, "lon": 3}, {"lat": 2, "lon": 1},
        ], "container": "file"}],
        "paths": [{"name": "Untitled Path", "points": [
            {"lat": 1, "lon": 2}, {"lat": 1.01, "lon": 2},
        ], "container": "file"}],
        "cameras": [{"name": "CAM-001", "lat": 1, "lon": 2, "container": "file"}],
        "icons": [{"name": "Car", "lat": 1, "lon": 2, "container": "file"}],
    }
    payload[kind][0]["manualPlacement"] = True
    request = GenerateRequest.model_validate(payload)
    result = kml_tree(build_kml(
        request.pins, request.polygons, request.cameras,
        request.paths, request.icons, request.nodes,
    ))
    name = {"pins": "ATR-001", "polygons": "Area", "paths": "Untitled Path", "cameras": "CAM-001", "icons": "Car"}[kind]
    assert {"placemark": name} in result[0]["children"]
    # The explicit placement survives the validated My Places save/load payload.
    from app.models import MyPlacesDocument
    saved = {kind: [{**payload[kind][0], "id": "moved"}]}
    restored = MyPlacesDocument.model_validate(saved).model_dump(by_alias=True)
    assert restored[kind][0]["manualPlacement"] is True

@pytest.mark.parametrize("kind", ["polygons", "paths", "cameras", "icons"])
def test_explicit_pin_parent_overrides_default_pairing_and_survives_storage(kind):
    shapes = {
        "polygons": {"name": "Area", "ring": [
            {"lat": 0, "lon": 1}, {"lat": 0, "lon": 3},
            {"lat": 2, "lon": 3}, {"lat": 2, "lon": 1},
        ]},
        "paths": {"name": "Untitled Path", "points": [{"lat": 1, "lon": 2}, {"lat": 1.01, "lon": 2}]},
        "cameras": {"name": "CAM-001", "lat": 1, "lon": 2},
        "icons": {"name": "Car", "lat": 1, "lon": 2},
    }
    shape = {**shapes[kind], "manualPlacement": True, "manualParentPinId": "chosen"}
    payload = {
        "pins": [
            {"id": "original", "lat": 1, "lon": 2, "type": "ATR", "container": "old"},
            {"id": "chosen", "lat": 5, "lon": 6, "type": "TMC", "nameOverride": "TMC-099", "container": "new"},
        ],
        "nodes": [{"key": "old", "name": "Old"}, {"key": "new", "name": "New"}],
        kind: [{**shape, "container": "new"}],
    }
    request = GenerateRequest.model_validate(payload)
    result = kml_tree(build_kml(request.pins, request.polygons, request.cameras, request.paths, request.icons, request.nodes))
    assert result == [
        {"folder": "Old", "children": [{"folder": "ATR", "children": [{"placemark": "ATR-001"}]}]},
        {"folder": "New", "children": [{"folder": "TMC", "children": [
            {"placemark": "TMC-099"}, {"placemark": shape["name"]},
        ]}]},
    ]
    from app.models import MyPlacesDocument
    restored = MyPlacesDocument.model_validate({kind: [{**shape, "id": "item"}]}).model_dump(by_alias=True)
    assert restored[kind][0]["manualParentPinId"] == "chosen"

    # Exporting only the item (without its parent pin) still writes it once.
    setattr(request, "pins", [])
    result = kml_tree(build_kml(request.pins, request.polygons, request.cameras, request.paths, request.icons, request.nodes))
    assert result[1]["children"] == [{"placemark": shape["name"]}]
