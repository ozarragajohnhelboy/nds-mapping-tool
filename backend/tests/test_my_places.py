"""My Places: each person's own work, kept between sessions.

Two things are worth guarding here and they are not the SQL. The first is that
the store is keyed by the Windows *login* and never by the display name, since
two people can share a display name and one of them would be handed the other's
map. The second is that "nothing saved" and "saved an empty map" stay different
answers all the way through, because collapsing them would make clearing your
map something the next sign-in silently undoes.
"""

import pytest
from fastapi.testclient import TestClient

from app import ntlm_sso, routes
from app.config import get_settings
from app.main import create_app

from conftest import TEST_JWT_SECRET, auth_header


class FakeStore:
    """The my_places table, as a dict keyed the way the real one is."""

    def __init__(self):
        self.rows: dict[str, dict] = {}
        self.saves: list[tuple[str, dict]] = []

    def load(self, *, username, database_url=None):
        return self.rows.get(username)

    def save(self, *, username, document, database_url=None):
        self.saves.append((username, document))
        self.rows[username] = document

    def clear(self, *, username, database_url=None):
        self.rows.pop(username, None)


@pytest.fixture
def store(monkeypatch):
    fake = FakeStore()
    monkeypatch.setattr(routes, "load_my_places", fake.load)
    monkeypatch.setattr(routes, "save_my_places", fake.save)
    monkeypatch.setattr(routes, "clear_my_places", fake.clear)
    return fake


@pytest.fixture
def client(tmp_path, monkeypatch, store):
    monkeypatch.setenv("USAGE_LOG_PATH", str(tmp_path / "usage.jsonl"))
    monkeypatch.setenv("JWT_SECRET", TEST_JWT_SECRET)
    monkeypatch.setattr(ntlm_sso, "resolve_created_by_display_name", lambda _user: None)
    get_settings.cache_clear()
    yield TestClient(create_app(), headers=auth_header(username="nds-26013"))
    get_settings.cache_clear()


def a_pin(**over) -> dict:
    """One pin, in the camelCase the browser sends."""
    return {
        "lat": 40.1,
        "lon": -75.2,
        "origName": "Main & 3rd",
        "type": "TMC",
        "label": "",
        "customId": "",
        "nameOverride": "",
        "persons": None,
        "cameraCount": None,
        "locationNotes": "",
        "tmcDuration": "",
        "atrVolume": False,
        "atrClass": False,
        "atrSpeed": False,
        "atrLarge": False,
        "atrColorKey": "red",
        "otherColorKey": "ylw",
        "otherSuffix": "",
        "sourceName": "",
        "sourceColorKey": "",
        "sourceFolder": [],
        "description": "",
        **over,
    }


def test_a_fresh_account_has_nothing_saved(client):
    body = client.get("/api/my-places").json()
    assert body == {"saved": False, "document": None}


def test_saving_then_signing_in_again_brings_the_work_back(client):
    client.put("/api/my-places", json={"pins": [a_pin()], "region": "NOCAL"})

    body = client.get("/api/my-places").json()
    assert body["saved"] is True
    assert [pin["origName"] for pin in body["document"]["pins"]] == ["Main & 3rd"]


def test_a_cleared_map_stays_cleared(client):
    """The whole reason `saved` exists: an empty map is a decision, not a gap."""
    client.put("/api/my-places", json={"pins": [a_pin()]})
    client.put("/api/my-places", json={"pins": []})

    body = client.get("/api/my-places").json()
    assert body["saved"] is True
    assert body["document"]["pins"] == []


def test_saving_replaces_rather_than_accumulates(client):
    client.put("/api/my-places", json={"pins": [a_pin(), a_pin()]})
    client.put("/api/my-places", json={"pins": [a_pin(origName="Only one")]})

    document = client.get("/api/my-places").json()["document"]
    assert [pin["origName"] for pin in document["pins"]] == ["Only one"]


def test_deleting_takes_it_back_to_a_fresh_start(client):
    client.put("/api/my-places", json={"pins": [a_pin()]})

    assert client.delete("/api/my-places").json() == {"saved": False, "document": None}
    assert client.get("/api/my-places").json()["saved"] is False


def test_the_store_is_keyed_by_the_login_not_the_display_name(client, store):
    """Two people share a display name; neither should see the other's map."""
    client.put("/api/my-places", json={"pins": [a_pin()]})

    assert [username for username, _document in store.saves] == ["nds-26013"]


def test_one_persons_work_is_invisible_to_another(store, tmp_path, monkeypatch):
    monkeypatch.setenv("USAGE_LOG_PATH", str(tmp_path / "usage.jsonl"))
    monkeypatch.setenv("JWT_SECRET", TEST_JWT_SECRET)
    monkeypatch.setattr(ntlm_sso, "resolve_created_by_display_name", lambda _user: None)
    get_settings.cache_clear()
    app = create_app()

    mine = TestClient(app, headers=auth_header(username="nds-26013"))
    theirs = TestClient(app, headers=auth_header(username="nds-99999"))

    mine.put("/api/my-places", json={"pins": [a_pin()]})

    assert theirs.get("/api/my-places").json() == {"saved": False, "document": None}
    get_settings.cache_clear()


def test_an_unsigned_request_is_turned_away(client):
    assert client.get("/api/my-places", headers={"Authorization": ""}).status_code == 401


def test_the_region_travels_with_the_pins(client):
    """Region governs how pins are numbered — restoring one without it would
    bring the work back wearing another region's settings."""
    client.put("/api/my-places", json={"pins": [a_pin()], "region": "SOCAL"})

    assert client.get("/api/my-places").json()["document"]["region"] == "SOCAL"


def test_a_row_written_by_an_older_build_does_not_break_sign_in(client, store):
    """It opens empty and the next save rewrites it — far better than a 500
    that leaves somebody unable to start the app at all."""
    store.rows["nds-26013"] = {"pins": [{"lat": "not a number"}]}

    assert client.get("/api/my-places").json() == {"saved": False, "document": None}


def test_the_stored_shape_is_the_wire_shape(client, store):
    """Stored camelCase, so what goes into the column is what comes back out of
    the API — one format, not two kept in step by hand."""
    client.put("/api/my-places", json={"pins": [a_pin()]})

    _username, document = store.saves[0]
    assert "origName" in document["pins"][0]
    assert "orig_name" not in document["pins"][0]


def test_a_database_that_is_down_says_so_rather_than_looking_empty(
    client, monkeypatch
):
    """An empty answer would read as 'your work is gone' — the worst possible
    lie to tell somebody whose map is merely unreachable."""

    def explode(**_kwargs):
        raise RuntimeError("connection refused")

    monkeypatch.setattr(routes, "load_my_places", explode)

    # RuntimeError is not one of the handled types, so it surfaces rather than
    # being mistaken for "nothing saved".
    with pytest.raises(RuntimeError):
        client.get("/api/my-places")


def test_client_ids_survive_a_round_trip(client):
    """A camera remembers its pin by client id — reissuing ids on restore would
    bring every camera back orphaned."""
    client.put(
        "/api/my-places",
        json={
            "pins": [a_pin(id="pin-1")],
            "cameras": [
                {"id": "cam-1", "pinId": "pin-1", "name": "CAM", "lat": 40.1, "lon": -75.2}
            ],
        },
    )

    document = client.get("/api/my-places").json()["document"]
    assert document["pins"][0]["id"] == "pin-1"
    assert document["cameras"][0]["pinId"] == "pin-1"


def test_a_deliberate_gap_in_the_numbering_survives(client):
    """seq is why a pin can be number 5 with no number 4 — restore by list
    position would quietly close the gap."""
    client.put("/api/my-places", json={"pins": [a_pin(id="p", seq=5)]})

    assert client.get("/api/my-places").json()["document"]["pins"][0]["seq"] == 5


def test_a_stale_mileage_reading_is_not_restored(client):
    """It goes stale when either end moves and is retaken from the card."""
    client.put(
        "/api/my-places",
        json={"pins": [a_pin(pricingDistance={"metres": 1200, "label": "old"})]},
    )

    assert "pricingDistance" not in client.get("/api/my-places").json()["document"]["pins"][0]


def test_kept_file_rows_survive_a_sign_out(client):
    """The filename is a row in My Places, not a count it dissolves into — so
    the row has to come back named, holding the same items."""
    client.put(
        "/api/my-places",
        json={
            "pins": [a_pin(id="p1")],
            "files": [
                {"id": "f1", "name": "client.kmz", "openedAt": 17, "items": ["p1"]}
            ],
        },
    )

    document = client.get("/api/my-places").json()["document"]
    assert document["files"] == [
        {
            "id": "f1",
            "name": "client.kmz",
            "openedAt": 17,
            "items": ["p1"],
            "parentId": None,
        }
    ]


def test_where_everything_is_filed_survives_a_sign_out(client):
    """A file dragged into a folder names the folder, and a folder holds what
    was dragged into it — both are what the browser draws the tree from."""
    client.put(
        "/api/my-places",
        json={
            "pins": [a_pin(id="p1"), a_pin(id="p2")],
            "files": [
                {"id": "f1", "name": "client.kmz", "openedAt": 17, "items": ["p1"], "parentId": "a"}
            ],
            "folders": [
                {"id": "a", "name": "Site A", "parentId": None, "createdAt": 1, "items": ["p2"]}
            ],
        },
    )

    document = client.get("/api/my-places").json()["document"]
    assert document["files"][0]["parentId"] == "a"
    assert document["folders"][0]["items"] == ["p2"]


def test_the_analysts_folders_survive_a_sign_out(client):
    """A folder is a name and the folder it sits in; both have to come back
    for the browser to draw the nesting again."""
    client.put(
        "/api/my-places",
        json={
            "folders": [
                {"id": "a", "name": "Site A", "parentId": None, "createdAt": 1},
                {"id": "n", "name": "North", "parentId": "a", "createdAt": 2},
            ],
        },
    )

    document = client.get("/api/my-places").json()["document"]
    assert document["folders"] == [
        {"id": "a", "name": "Site A", "parentId": None, "createdAt": 1, "items": [], "within": None},
        {"id": "n", "name": "North", "parentId": "a", "createdAt": 2, "items": [], "within": None},
    ]


def test_a_folder_made_inside_a_file_or_its_atr_folder_survives_a_sign_out(client):
    """New folder on a kept file, or on the ATR folder inside it: the folder
    names the file as its parent, and the one in ATR says so — both have to
    come back for the browser to draw them where they were made."""
    client.put(
        "/api/my-places",
        json={
            "files": [{"id": "f1", "name": "routes.xlsx", "openedAt": 17, "items": []}],
            "folders": [
                {"id": "a", "name": "In the file", "parentId": "f1", "createdAt": 1},
                {
                    "id": "b",
                    "name": "In its ATR",
                    "parentId": "f1",
                    "createdAt": 2,
                    "within": {"role": "type", "path": ["ATR"]},
                },
            ],
        },
    )

    folders = client.get("/api/my-places").json()["document"]["folders"]
    assert [(f["id"], f["parentId"], f["within"]) for f in folders] == [
        ("a", "f1", None),
        ("b", "f1", {"role": "type", "path": ["ATR"]}),
    ]


def test_a_folder_inside_a_folder_of_the_arrangement_must_say_which(client):
    """A `within` with no path, or a role the arrangement does not have, is
    refused at the door rather than drawn somewhere nobody made it."""
    for within in ({"role": "type", "path": []}, {"role": "pins", "path": ["ATR"]}):
        response = client.put(
            "/api/my-places",
            json={"folders": [{"id": "a", "name": "A", "parentId": None, "createdAt": 1, "within": within}]},
        )
        assert response.status_code == 422


def test_a_document_saved_when_groups_could_be_renamed_still_loads(client, store):
    """Rows written while the panel let its groups be renamed carry a
    `folderNames` map on the document and on each file. The panel's folders
    are the file's own now, named as the file names them, so the map is
    dropped on the way in rather than failing the load — and a row written
    before folders existed at all reads as having none."""
    store.rows["nds-26013"] = {
        "pins": [a_pin(id="p1")],
        "files": [
            {
                "id": "f1",
                "name": "client.kmz",
                "openedAt": 17,
                "items": ["p1"],
                "folderNames": {"pins": "Study points"},
            }
        ],
        "folderNames": {"pins": "Counts"},
    }

    document = client.get("/api/my-places").json()["document"]
    assert "folderNames" not in document
    assert "folderNames" not in document["files"][0]
    assert document["folders"] == []


def test_the_study_folder_names_are_kept_with_the_document(client):
    """The one field here that is not scoped to My Places: those folders belong
    to the document, and this row is the only place their names are kept
    (DEV-356)."""
    client.put(
        "/api/my-places",
        json={
            "pins": [a_pin(id="p1")],
            "studyFolders": {"ATR": "ATR (48 Hr Volume Class Speed)"},
        },
    )

    document = client.get("/api/my-places").json()["document"]
    assert document["studyFolders"] == {"ATR": "ATR (48 Hr Volume Class Speed)"}


def test_a_document_saved_before_study_folders_could_be_renamed_still_loads(client, store):
    """No names kept means every study folder is called after its type, which
    is exactly what an empty map means."""
    store.rows["nds-26013"] = {"pins": [a_pin(id="p1")]}

    document = client.get("/api/my-places").json()["document"]
    assert document["studyFolders"] == {}


def test_each_atr_pin_keeps_the_color_it_was_given(client):
    """Red, green and purple, one per pin — none of them in step with another
    (DEV-357)."""
    colors = ["purple", "red", "grn"]
    client.put(
        "/api/my-places",
        json={
            "pins": [
                a_pin(id=f"p{i}", type="ATR", atrColorKey=color)
                for i, color in enumerate(colors)
            ]
        },
    )

    pins = client.get("/api/my-places").json()["document"]["pins"]
    assert [pin["atrColorKey"] for pin in pins] == colors


def test_a_row_saved_before_atr_colors_keeps_the_colors_it_showed(client, store):
    """Written when the only choice was South Central's speed toggle, which
    turned a pin green: the pins come back the colors they were, and the next
    save writes a color and no longer the flag."""
    legacy = []
    for pin_id, speed in (("green", True), ("red", False)):
        pin = a_pin(id=pin_id, type="ATR", speedRequest=speed)
        del pin["atrColorKey"]
        legacy.append(pin)
    store.rows["nds-26013"] = {"pins": legacy}

    document = client.get("/api/my-places").json()["document"]
    assert [pin["atrColorKey"] for pin in document["pins"]] == ["grn", "red"]
    assert all("speedRequest" not in pin for pin in document["pins"])

    client.put("/api/my-places", json=document)
    _username, saved = store.saves[-1]
    assert [pin["atrColorKey"] for pin in saved["pins"]] == ["grn", "red"]
    assert all("speedRequest" not in pin for pin in saved["pins"])


def test_a_dwy_pin_its_teal_area_and_its_folder_name_are_kept(client):
    """DEV-358: the study type, the color the area took when it was made, and
    what the analyst called the DWY folder all come back after a sign-out."""
    ring = [
        {"lat": 40.1, "lon": -75.3},
        {"lat": 40.1, "lon": -75.1},
        {"lat": 40.2, "lon": -75.1},
    ]
    client.put(
        "/api/my-places",
        json={
            "pins": [a_pin(id="d1", type="DWY")],
            "polygons": [
                {"id": "a1", "name": "Driveway", "ring": ring, "color": "teal"},
                {"id": "a2", "name": "Site", "ring": ring},
            ],
            "studyFolders": {"DWY": "Driveways"},
        },
    )

    document = client.get("/api/my-places").json()["document"]
    assert [pin["type"] for pin in document["pins"]] == ["DWY"]
    assert [(area["id"], area["color"]) for area in document["polygons"]] == [
        ("a1", "teal"),
        ("a2", ""),
    ]
    assert document["studyFolders"] == {"DWY": "Driveways"}


def test_every_pins_location_details_survive_a_sign_out(client):
    """DEV-365: Camera, Person and Location Notes on every type, each pin's own
    — zero is a count, and a count nobody gave stays empty."""
    notes = 'Gate code 4471 — ask for "Sam".\n\nPark on the east side & walk in.'
    details = [
        ("t1", "TMC", 2, 3, notes),
        ("a1", "ATR", 0, 0, ""),
        ("d1", "DWY", 1, None, "Two driveways"),
        ("o1", "OTHER", None, 4, ""),
    ]
    client.put(
        "/api/my-places",
        json={
            "pins": [
                a_pin(id=pin_id, type=pin_type, cameraCount=cams, persons=people,
                      locationNotes=text)
                for pin_id, pin_type, cams, people, text in details
            ]
        },
    )

    pins = client.get("/api/my-places").json()["document"]["pins"]
    assert [
        (pin["id"], pin["type"], pin["cameraCount"], pin["persons"], pin["locationNotes"])
        for pin in pins
    ] == details


def test_a_row_saved_before_location_details_keeps_only_tmc_person_counts(client, store):
    """Saved when only a TMC pin had a Persons field: a TMC pin keeps its count,
    and every other type loses the 1 it was made with, which nobody entered."""
    legacy = []
    for pin_id, pin_type, persons in (("t1", "TMC", 3), ("t2", "TMC", 1), ("a1", "ATR", 1),
                                      ("o1", "OTHER", 1)):
        pin = a_pin(id=pin_id, type=pin_type, persons=persons)
        del pin["cameraCount"], pin["locationNotes"]
        legacy.append(pin)
    store.rows["nds-26013"] = {"pins": legacy}

    pins = client.get("/api/my-places").json()["document"]["pins"]
    assert [(pin["id"], pin["persons"]) for pin in pins] == [
        ("t1", 3), ("t2", 1), ("a1", None), ("o1", None),
    ]
    assert all(pin["cameraCount"] is None and pin["locationNotes"] == "" for pin in pins)


@pytest.mark.parametrize("field", ["cameraCount", "persons"])
@pytest.mark.parametrize("value", [-1, 2.5, "two"])
def test_a_count_that_is_not_a_whole_number_is_refused(client, field, value):
    response = client.put("/api/my-places", json={"pins": [a_pin(**{field: value})]})
    assert response.status_code == 422


def test_an_area_color_this_build_does_not_know_does_not_lose_the_row(client, store):
    """The row is somebody's saved work: an area in a color with no style here
    comes back in the usual yellow rather than the whole row being discarded."""
    ring = [{"lat": 40.1, "lon": -75.3}, {"lat": 40.1, "lon": -75.1}, {"lat": 40.2, "lon": -75.1}]
    store.rows["nds-26013"] = {
        "pins": [a_pin(id="p1")],
        "polygons": [{"id": "a1", "name": "", "ring": ring, "color": "magenta"}],
    }

    body = client.get("/api/my-places").json()
    assert body["saved"] is True
    assert [area["color"] for area in body["document"]["polygons"]] == [""]


def test_routes_are_kept_now(client):
    """A route list is a file in the panel like any other. Keeping its row while
    losing the routes under it would leave a folder over nothing."""
    client.put(
        "/api/my-places",
        json={
            "routes": [
                {
                    "id": "r1",
                    "name": "Route 001",
                    "beginning": {"at": {"lat": 40.0, "lon": -75.0}, "label": "A"},
                    "ending": {"at": {"lat": 40.1, "lon": -75.1}, "label": "B"},
                    "points": [{"lat": 40.0, "lon": -75.0}],
                    "stops": [{"pinId": "p1", "moved": False}],
                }
            ]
        },
    )

    routes = client.get("/api/my-places").json()["document"]["routes"]
    assert [route["name"] for route in routes] == ["Route 001"]
    assert routes[0]["stops"][0]["pinId"] == "p1"


def test_a_straight_fallback_route_is_still_one_after_a_sign_out(client):
    """DEV-382: a route the router could not drive is drawn dashed and says so
    on its card. Signing in again must not quietly turn it back into a line
    that passes for a road route."""
    end = {"at": {"lat": 41.833, "lon": -73.8905}, "label": "Creek Rd"}
    client.put(
        "/api/my-places",
        json={
            "routes": [
                {
                    "id": "driven",
                    "name": "Route 001",
                    "beginning": end,
                    "ending": end,
                    "points": [],
                },
                {
                    "id": "fallback",
                    "name": "Route 002",
                    "beginning": end,
                    "ending": end,
                    "points": [],
                    "straight": True,
                },
            ]
        },
    )

    routes = client.get("/api/my-places").json()["document"]["routes"]
    assert [(route["id"], route["straight"]) for route in routes] == [
        ("driven", False),
        ("fallback", True),
    ]


def test_a_route_saved_before_fallbacks_were_marked_loads_as_driven(client, store):
    """A row written before DEV-382 has no `straight` at all."""
    end = {"at": {"lat": 41.833, "lon": -73.8905}}
    store.rows["nds-26013"] = {
        "routes": [{"id": "r1", "name": "Route 001", "beginning": end, "ending": end}]
    }

    routes = client.get("/api/my-places").json()["document"]["routes"]
    assert routes[0]["straight"] is False


def test_an_atr_pins_street_choices_survive_a_sign_out(client):
    """DEV-385: the main street's direction, the position against the secondary
    street and an added tertiary street all come back as the analyst left
    them — the tertiary street's box even while it is still empty."""
    streets = {
        "city": "", "county": "", "state": "",
        "mainStreet": "Roa Rd", "secondaryStreet": "Alex Ave", "tertiaryStreet": "Roxy Ave",
    }
    client.put(
        "/api/my-places",
        json={
            "pins": [
                a_pin(id="a1", type="ATR", mainStreetDirection="EW",
                      secondaryStreetPosition="west", tertiaryStreetAdded=True, place=streets),
                a_pin(id="a2", type="ATR", tertiaryStreetAdded=True),
                a_pin(id="t1"),
            ]
        },
    )

    pins = client.get("/api/my-places").json()["document"]["pins"]
    assert [
        (pin["id"], pin["mainStreetDirection"], pin["secondaryStreetPosition"],
         pin["tertiaryStreetAdded"], pin["place"]["tertiaryStreet"])
        for pin in pins
    ] == [
        ("a1", "EW", "west", True, "Roxy Ave"),
        ("a2", "NS", "", True, ""),
        ("t1", "NS", "", False, ""),
    ]


def test_a_street_choice_this_build_does_not_know_does_not_lose_the_row(client, store):
    """The row is somebody's saved work: a direction or position with no
    meaning here reads as NS and no position, rather than the whole row being
    discarded."""
    store.rows["nds-26013"] = {
        "pins": [a_pin(id="a1", type="ATR", mainStreetDirection="NE",
                       secondaryStreetPosition="behind")],
    }

    body = client.get("/api/my-places").json()
    assert body["saved"] is True
    [pin] = body["document"]["pins"]
    assert (pin["mainStreetDirection"], pin["secondaryStreetPosition"]) == ("NS", "")


def test_a_row_saved_when_imported_lines_were_locked_still_loads(client, store):
    """Lines that came in with a file used to be saved with `locked: true` and
    drawn without edit handles. Every line is editable now (DEV-380): the row
    still loads, the line keeps everything else it had, and the flag is gone."""
    points = [{"lat": 40.1, "lon": -75.3}, {"lat": 40.12, "lon": -75.28}]
    store.rows["nds-26013"] = {
        "paths": [{
            "id": "l1",
            "name": "Client route",
            "points": points,
            "color": "blue",
            "sourceFolder": ["Routes"],
            "locked": True,
        }],
    }

    body = client.get("/api/my-places").json()
    assert body["saved"] is True
    [line] = body["document"]["paths"]
    assert (line["id"], line["name"], line["points"], line["color"], line["sourceFolder"]) == (
        "l1", "Client route", points, "blue", ["Routes"],
    )
    assert "locked" not in line
