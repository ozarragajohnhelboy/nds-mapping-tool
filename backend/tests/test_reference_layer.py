"""The national pricing map: parsing, hot-swapping, and staying out of exports."""
import io
import zipfile

import pytest
from fastapi.testclient import TestClient

from app import ntlm_sso, reference_layer, routes
from app.config import get_settings
from app.main import create_app
from app.reference_layer import ReferenceLayerError, parse_layer

from conftest import TEST_JWT_SECRET, auth_header

# A miniature pricing map with the shapes and the quirks the real file has: a
# StyleMap indirection, a folder tree, a polygon with a hole, a LineString twin
# and an icon-only point.
SAMPLE_KML = """<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
<Document>
  <name>Test Pricing Map</name>
  <StyleMap id="tier">
    <Pair><key>normal</key><styleUrl>#tier-normal</styleUrl></Pair>
    <Pair><key>highlight</key><styleUrl>#tier-hot</styleUrl></Pair>
  </StyleMap>
  <Style id="tier-normal">
    <LineStyle><color>ff0000ff</color><width>3</width></LineStyle>
    <PolyStyle><color>4d00aaff</color></PolyStyle>
  </Style>
  <Style id="tier-hot">
    <LineStyle><color>ff00ff00</color><width>9</width></LineStyle>
  </Style>
  <Style id="marker">
    <IconStyle>
      <scale>1.1</scale>
      <Icon><href>http://maps.google.com/mapfiles/kml/paddle/red-circle.png</href></Icon>
    </IconStyle>
    <LabelStyle><scale>0</scale></LabelStyle>
  </Style>
  <Folder>
    <name>SOUTHEAST</name>
    <Folder>
      <name>Tiers</name>
      <Placemark>
        <name>Tier 1</name>
        <styleUrl>#tier</styleUrl>
        <Polygon>
          <outerBoundaryIs><LinearRing><coordinates>
            -84.1,35.1,0 -84.2,35.2,0 -84.3,35.1,0 -84.1,35.1,0
          </coordinates></LinearRing></outerBoundaryIs>
          <innerBoundaryIs><LinearRing><coordinates>
            -84.15,35.12,0 -84.18,35.15,0 -84.2,35.12,0 -84.15,35.12,0
          </coordinates></LinearRing></innerBoundaryIs>
        </Polygon>
      </Placemark>
      <Placemark>
        <name>Tier 1 outline</name>
        <styleUrl>#tier</styleUrl>
        <LineString><coordinates>
          -84.1,35.1,0 -84.2,35.2,0 -84.3,35.1,0
        </coordinates></LineString>
      </Placemark>
      <Placemark>
        <name>Knoxville</name>
        <styleUrl>#marker</styleUrl>
        <LookAt><longitude>-83.9</longitude><latitude>35.9</latitude></LookAt>
        <Point><coordinates>-83.92727179834587,35.96613201090764,0</coordinates></Point>
      </Placemark>
    </Folder>
  </Folder>
</Document>
</kml>
"""


def write_kmz(path, kml: str = SAMPLE_KML) -> None:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("doc.kml", kml)
    path.write_bytes(buffer.getvalue())


@pytest.fixture
def layer_dir(tmp_path, monkeypatch):
    """An isolated national_pricing_map/ folder, with the parse cache cleared."""
    directory = tmp_path / "national_pricing_map"
    directory.mkdir()
    monkeypatch.setenv("REFERENCE_LAYER_DIR", str(directory))
    monkeypatch.setattr(reference_layer, "_cache", None)
    get_settings.cache_clear()
    yield directory
    get_settings.cache_clear()


@pytest.fixture
def client(layer_dir, monkeypatch, tmp_path):
    monkeypatch.setenv("USAGE_LOG_PATH", str(tmp_path / "usage.jsonl"))
    monkeypatch.setenv("JWT_SECRET", TEST_JWT_SECRET)
    monkeypatch.setattr(ntlm_sso, "resolve_created_by_display_name", lambda _user: None)
    monkeypatch.setattr(routes, "record_file_activity", lambda **record: None)
    get_settings.cache_clear()
    yield TestClient(create_app(), headers=auth_header())
    get_settings.cache_clear()


# ── Parsing ──────────────────────────────────────────────────────────────────


def test_parses_every_geometry_with_its_folder(layer_dir):
    write_kmz(layer_dir / "pricing.kmz")
    payload = parse_layer(layer_dir / "pricing.kmz")

    assert payload["name"] == "Test Pricing Map"
    assert payload["fileName"] == "pricing.kmz"
    kinds = [f["kind"] for f in payload["features"]]
    assert kinds == ["polygon", "line", "point"]
    assert all(f["folder"] == ["Test Pricing Map", "SOUTHEAST", "Tiers"] for f in payload["features"])


def test_each_feature_carries_its_folders_numbers_and_its_placemark(layer_dir):
    """What the Layers panel's tree is keyed on (DEV-369): names repeat, numbers do not."""
    write_kmz(layer_dir / "pricing.kmz")
    features = parse_layer(layer_dir / "pricing.kmz")["features"]

    # One number per folder, in step with the names, in document order.
    assert all(f["folderIds"] == [0, 1, 2] for f in features)
    # One placemark each, numbered through the file.
    assert [f["placemark"] for f in features] == [0, 1, 2]


# The quirks of the real map the tree has to survive: two sibling folders with
# one name, a city drawn as a MultiGeometry of two polygons, a nameless folder
# that is no row of its own, and folders and placemarks interleaved.
TREE_KML = """<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
  <name>Tree.kmz</name>
  <Folder>
    <name>NORTHEAST</name>
    <Placemark><name>Hub</name><Point><coordinates>-71,42,0</coordinates></Point></Placemark>
    <Folder>
      <name>Private Tier Map</name>
      <Placemark><name>Sterling</name><Point><coordinates>-77,39,0</coordinates></Point></Placemark>
    </Folder>
    <Folder>
      <name>Private Tier Map</name>
      <Placemark><name>Lowell</name><Point><coordinates>-71.3,42.6,0</coordinates></Point></Placemark>
    </Folder>
    <Folder>
      <Placemark>
        <name>Adelanto</name>
        <MultiGeometry>
          <Polygon><outerBoundaryIs><LinearRing><coordinates>
            -117.4,34.5,0 -117.5,34.6,0 -117.6,34.5,0 -117.4,34.5,0
          </coordinates></LinearRing></outerBoundaryIs></Polygon>
          <Polygon><outerBoundaryIs><LinearRing><coordinates>
            -117.3,34.5,0 -117.35,34.55,0 -117.38,34.5,0 -117.3,34.5,0
          </coordinates></LinearRing></outerBoundaryIs></Polygon>
        </MultiGeometry>
      </Placemark>
    </Folder>
    <Placemark><name>Boston</name><Point><coordinates>-71.06,42.36,0</coordinates></Point></Placemark>
  </Folder>
</Document>
</kml>
"""


def test_sibling_folders_of_one_name_keep_their_own_numbers(layer_dir):
    write_kmz(layer_dir / "pricing.kmz", TREE_KML)
    features = {f["name"]: f for f in parse_layer(layer_dir / "pricing.kmz")["features"] if f["kind"] == "point"}

    sterling, lowell = features["Sterling"], features["Lowell"]
    assert sterling["folder"] == lowell["folder"] == ["Tree.kmz", "NORTHEAST", "Private Tier Map"]
    assert sterling["folderIds"] != lowell["folderIds"]
    assert sterling["folderIds"][:2] == lowell["folderIds"][:2]


def test_a_multigeometry_placemark_is_one_placemark(layer_dir):
    write_kmz(layer_dir / "pricing.kmz", TREE_KML)
    features = parse_layer(layer_dir / "pricing.kmz")["features"]

    adelanto = [f for f in features if f.get("name") == "Adelanto"]
    assert [f["kind"] for f in adelanto] == ["polygon", "polygon"]
    assert adelanto[0]["placemark"] == adelanto[1]["placemark"]
    # Everything else is a placemark of its own.
    numbers = [f["placemark"] for f in features]
    assert len(set(numbers)) == len(features) - 1


def test_a_nameless_folder_is_no_folder_of_its_own(layer_dir):
    write_kmz(layer_dir / "pricing.kmz", TREE_KML)
    features = parse_layer(layer_dir / "pricing.kmz")["features"]

    adelanto = next(f for f in features if f.get("name") == "Adelanto")
    hub = next(f for f in features if f.get("name") == "Hub")
    assert adelanto["folder"] == hub["folder"] == ["Tree.kmz", "NORTHEAST"]
    assert adelanto["folderIds"] == hub["folderIds"]


def test_features_arrive_in_document_order(layer_dir):
    """Folders and placemarks interleaved, the order Google Earth lists them in."""
    write_kmz(layer_dir / "pricing.kmz", TREE_KML)
    names = [f["name"] for f in parse_layer(layer_dir / "pricing.kmz")["features"]]

    assert names == ["Hub", "Sterling", "Lowell", "Adelanto", "Adelanto", "Boston"]


def test_stylemap_resolves_to_its_normal_style(layer_dir):
    """Placemarks point at a StyleMap, so the 'normal' half is the real style."""
    write_kmz(layer_dir / "pricing.kmz")
    polygon = parse_layer(layer_dir / "pricing.kmz")["features"][0]

    # ff0000ff is opaque red in KML's aabbggrr, not the blue an RGBA read gives.
    assert polygon["style"]["strokeColor"] == "#ff0000"
    assert polygon["style"]["strokeOpacity"] == 1.0
    assert polygon["style"]["strokeWeight"] == 3.0
    # 4d00aaff: alpha 0x4d, then bgr -> #ffaa00.
    assert polygon["style"]["fillColor"] == "#ffaa00"
    assert polygon["style"]["fillOpacity"] == pytest.approx(0.302, abs=0.001)


def test_polygon_keeps_its_hole(layer_dir):
    write_kmz(layer_dir / "pricing.kmz")
    polygon = parse_layer(layer_dir / "pricing.kmz")["features"][0]

    assert len(polygon["rings"]) == 2
    assert polygon["rings"][0][0] == [-84.1, 35.1]


def test_point_carries_its_icon_and_hidden_label(layer_dir):
    write_kmz(layer_dir / "pricing.kmz")
    point = parse_layer(layer_dir / "pricing.kmz")["features"][2]

    assert point["at"] == [-83.92727, 35.96613]  # altitude dropped, 5 decimals
    # http would be refused as mixed content on an https deployment.
    assert point["style"]["icon"].startswith("https://")
    assert point["style"]["iconScale"] == 1.1
    assert point["style"]["hideLabel"] is True


def test_undeclared_namespace_prefix_still_parses(layer_dir):
    """Google Earth embeds third-party KML whose xsi: prefix is never declared.

    A strict parser rejects the whole document over it; binding the stray prefix
    is what keeps the real 17 MB file readable.
    """
    broken = SAMPLE_KML.replace(
        "<Folder>\n    <name>SOUTHEAST</name>",
        '<Folder xsi:schemaLocation="http://example.com/x.xsd">\n    <name>SOUTHEAST</name>',
        1,
    )
    write_kmz(layer_dir / "pricing.kmz", broken)

    assert len(parse_layer(layer_dir / "pricing.kmz")["features"]) == 3


def test_plain_kml_is_accepted(layer_dir):
    (layer_dir / "pricing.kml").write_text(SAMPLE_KML, encoding="utf-8")

    assert len(parse_layer(layer_dir / "pricing.kml")["features"]) == 3


def test_unreadable_archive_is_reported(layer_dir):
    (layer_dir / "pricing.kmz").write_bytes(b"not a zip file")

    with pytest.raises(ReferenceLayerError, match="not a readable KMZ"):
        parse_layer(layer_dir / "pricing.kmz")


def test_archive_without_kml_is_reported(layer_dir):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("readme.txt", "nothing to draw")
    (layer_dir / "pricing.kmz").write_bytes(buffer.getvalue())

    with pytest.raises(ReferenceLayerError, match="no .kml document"):
        parse_layer(layer_dir / "pricing.kmz")


# ── Swapping the file ────────────────────────────────────────────────────────


def test_replacing_the_file_is_picked_up_without_a_restart(layer_dir):
    """The point of the folder: a pricing change is a file swap, nothing more."""
    path = layer_dir / "pricing.kmz"
    write_kmz(path)
    assert reference_layer.get_layer()["name"] == "Test Pricing Map"

    write_kmz(path, SAMPLE_KML.replace("Test Pricing Map", "Pricing Map 2027"))
    # Same path, so only mtime/size tell the cache the file moved on. Filesystem
    # timestamps are coarse enough that a same-second rewrite needs a nudge.
    import os

    stat = path.stat()
    os.utime(path, (stat.st_atime, stat.st_mtime + 10))

    assert reference_layer.get_layer()["name"] == "Pricing Map 2027"


def test_newest_file_wins(layer_dir):
    import os

    write_kmz(layer_dir / "old.kmz")
    write_kmz(layer_dir / "new.kmz", SAMPLE_KML.replace("Test Pricing Map", "Newer"))
    stat = (layer_dir / "new.kmz").stat()
    os.utime(layer_dir / "new.kmz", (stat.st_atime, stat.st_mtime + 60))

    assert reference_layer.get_layer()["fileName"] == "new.kmz"


def test_empty_folder_means_no_layer(layer_dir):
    assert reference_layer.source_file() is None
    assert reference_layer.get_layer() is None


# ── The endpoint ─────────────────────────────────────────────────────────────


def test_endpoint_returns_the_layer(client, layer_dir):
    write_kmz(layer_dir / "pricing.kmz")

    response = client.get("/api/reference-layer")

    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "Test Pricing Map"
    assert len(body["features"]) == 3


def test_endpoint_returns_204_when_no_file_is_configured(client):
    response = client.get("/api/reference-layer")

    assert response.status_code == 204
    assert not response.content


def test_endpoint_reports_a_broken_file(client, layer_dir):
    (layer_dir / "pricing.kmz").write_bytes(b"not a zip file")

    response = client.get("/api/reference-layer")

    assert response.status_code == 422
    assert "not a readable KMZ" in response.json()["detail"]


def test_endpoint_needs_a_token(layer_dir):
    write_kmz(layer_dir / "pricing.kmz")
    get_settings.cache_clear()

    assert TestClient(create_app()).get("/api/reference-layer").status_code == 401


# ── The promise: reference only ──────────────────────────────────────────────


def test_export_never_carries_the_reference_layer(client, layer_dir):
    """The whole contract of this feature.

    /api/generate builds from the request body alone, so a pricing map sitting
    in national_pricing_map/ — and drawn on the user's screen — cannot reach the
    file they download. This asserts that end to end rather than by inspection.
    """
    write_kmz(layer_dir / "pricing.kmz")
    assert client.get("/api/reference-layer").status_code == 200

    response = client.post(
        "/api/generate",
        json={
            "pins": [
                {
                    "lat": 35.9,
                    "lon": -83.9,
                    "origName": "Knoxville",
                    "type": "TMC",
                    "label": "Knoxville",
                    "tmcDuration": "6HR",
                }
            ],
            "polygons": [],
            "paths": [],
            "cameras": [],
            # Not the SOUTHEAST the sample pricing map is filed under, so the
            # absence checks below cannot pass by accident.
            "region": "SOUTH_CENTRAL",
            "fileName": "Output",
        },
    )
    assert response.status_code == 200

    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        kml = archive.read("doc.kml").decode("utf-8")

    assert "Knoxville" in kml
    for absent in ("Test Pricing Map", "Tier 1", "SOUTHEAST"):
        assert absent not in kml
