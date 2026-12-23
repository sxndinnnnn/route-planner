"""Saving, reading, changing and deleting every shape, against the local Supabase."""
import uuid

import pytest
from app.routing.engine import get_engine
from synthetic import OSM_DATE, at

TRUCK = {"height_m": 3.8, "width_m": 2.5, "length_m": 9, "weight_t": 15}
LINE = {"type": "LineString", "coordinates": [at(1, 4), at(4, 4)]}  # three blocks of row 4
SHAPES = {
    "circle": {"shape": "circle", "radius_m": 120,
               "geometry": {"type": "Point", "coordinates": at(3, 3)}},
    "polygon": {"shape": "polygon", "geometry": {"type": "Polygon", "coordinates": [
        [at(1, 1), at(2, 1), at(2, 2), at(1, 1)]]}},
    "line": {"shape": "line", "geometry": LINE},
}


@pytest.fixture(autouse=True)
def roads(tile_path, monkeypatch):
    monkeypatch.setenv("VALHALLA_TILE_PATH", str(tile_path))
    get_engine.cache_clear()
    yield
    get_engine.cache_clear()


@pytest.fixture
def admin(people):
    yield people["admin"]
    for row in people["admin"].api("GET", "/api/restrictions").json():
        people["admin"].api("DELETE", f"/api/restrictions/{row['id']}")


@pytest.fixture
def truck(admin):
    return admin.api("POST", "/api/vehicle-types", json={**TRUCK, "name": uuid.uuid4().hex}).json()


def saved(admin, restriction_id):
    rows = admin.api("GET", "/api/restrictions").json()
    return next((row for row in rows if row["id"] == restriction_id), None)


@pytest.mark.parametrize("shape", SHAPES)
def test_each_shape_saves_reloads_edits_and_deletes(admin, truck, shape):
    created = admin.api("POST", "/api/restrictions", json={"name": "A", **SHAPES[shape]})
    assert created.status_code == 201, created.text
    row = created.json()
    assert saved(admin, row["id"]) == row
    assert row["geometry"]["coordinates"] == SHAPES[shape]["geometry"]["coordinates"]
    assert len(row["cuts"]) == (3 if shape == "line" else 0)
    assert row["cuts_outdated"] is False

    path = f"/api/restrictions/{row['id']}"
    change = {"name": "B", "reason": "Narrow", "active": False, "blocks_all_types": False,
              "vehicle_type_ids": [truck["id"]], "valid_from": "2027-01-01T00:00:00+05:30"}
    changed = admin.api("PATCH", path, json=change).json()
    assert saved(admin, row["id"]) == changed
    assert (changed["name"], changed["reason"], changed["active"]) == ("B", "Narrow", False)
    assert changed["vehicle_type_ids"] == [truck["id"]]
    assert sorted(map(str, changed["cuts"])) == sorted(map(str, row["cuts"]))
    assert changed["updated_at"] > row["updated_at"]

    everyone = admin.api("PATCH", path, json={"blocks_all_types": True, "valid_from": None}).json()
    assert (everyone["vehicle_type_ids"], everyone["valid_from"]) == ([], None)

    assert admin.api("DELETE", path).status_code == 204
    assert saved(admin, row["id"]) is None


def test_moving_a_line_makes_new_cuts(admin):
    row = admin.api("POST", "/api/restrictions", json={"name": "A", **SHAPES["line"]}).json()
    moved = {"type": "LineString", "coordinates": [at(1, 7), at(2, 7)]}
    changed = admin.api("PATCH", f"/api/restrictions/{row['id']}", json={"geometry": moved}).json()
    assert len(changed["cuts"]) == 1
    assert saved(admin, row["id"])["cuts"] == changed["cuts"]


def test_preview_matches_what_is_saved(admin):
    preview = admin.api("POST", "/api/restrictions/preview", json={"geometry": LINE}).json()
    assert len(preview["segments"]) == 3
    row = admin.api("POST", "/api/restrictions", json={"name": "A", "shape": "line",
                                                       "geometry": LINE}).json()
    rounded = [[[round(v, 9) for v in p] for p in cut["coordinates"][0]]
               for cut in preview["cuts"]]
    assert sorted(rounded) == sorted(
        [[[round(v, 9) for v in p] for p in cut["coordinates"][0]] for cut in row["cuts"]])


def test_lines_from_older_road_data_are_marked_and_can_be_redone(admin, monkeypatch):
    row = admin.api("POST", "/api/restrictions", json={"name": "A", **SHAPES["line"]}).json()
    path = f"/api/restrictions/{row['id']}"
    new_date = OSM_DATE.replace("2027", "2028")
    monkeypatch.setitem(get_engine().tiles, "osm_data_date", new_date)
    assert saved(admin, row["id"])["cuts_outdated"] is True
    # Switching it off or renaming it must not hide that.
    assert admin.api("PATCH", path, json={"active": False}).json()["cuts_outdated"] is True
    redone = admin.api("PATCH", path, json={"geometry": row["geometry"]}).json()
    assert redone["cuts_outdated"] is False


def test_line_away_from_roads_is_refused_and_nothing_is_saved(admin):
    sea = {"type": "LineString", "coordinates": [[79.5, 6.5], [79.51, 6.5]]}
    for path, body in (("/api/restrictions", {"name": "A", "shape": "line", "geometry": sea}),
                       ("/api/restrictions/preview", {"geometry": sea})):
        response = admin.api("POST", path, json=body)
        assert response.status_code == 422
        assert response.json()["message"]
    assert admin.api("GET", "/api/restrictions").json() == []


def test_a_failed_change_leaves_the_restriction_as_it_was(admin):
    row = admin.api("POST", "/api/restrictions", json={"name": "A", **SHAPES["line"]}).json()
    unknown = {"name": "B", "blocks_all_types": False, "vehicle_type_ids": [str(uuid.uuid4())]}
    response = admin.api("PATCH", f"/api/restrictions/{row['id']}", json=unknown)
    assert response.status_code == 422
    assert "truck type" in response.json()["message"]
    assert saved(admin, row["id"]) == row


@pytest.mark.parametrize("change, problem", [
    ({"blocks_all_types": False}, "at least one truck type"),
    ({"valid_from": "2027-02-01T00:00:00Z", "valid_to": "2027-01-01T00:00:00Z"}, "end date"),
    ({"radius_m": None}, "needs a radius"),
    ({"name": None}, "string"),
    ({"surprise": 1}, "not permitted"),
])
def test_bad_changes_are_explained(admin, change, problem):
    row = admin.api("POST", "/api/restrictions", json={"name": "A", **SHAPES["circle"]}).json()
    response = admin.api("PATCH", f"/api/restrictions/{row['id']}", json=change)
    assert response.status_code == 422
    assert problem in response.json()["details"]["problems"][0]["problem"]


def test_truck_types(admin, people, truck):
    path = f"/api/vehicle-types/{truck['id']}"
    assert admin.api("PATCH", path, json={"height_m": 4.1}).json()["height_m"] == 4.1
    assert admin.api("PATCH", path, json={"active": False}).json()["active"] is False
    assert truck["id"] in [t["id"] for t in people["planner"].api("GET", "/api/vehicle-types"
                                                                  ).json()]
    copy = admin.api("POST", "/api/vehicle-types", json={**TRUCK, "name": truck["name"]})
    assert (copy.status_code, copy.json()["code"]) == (409, "ALREADY_EXISTS")
    assert admin.api("POST", "/api/vehicle-types", json={**TRUCK, "name": "x", "height_m": 0}
                     ).status_code == 422


def test_planner_cannot_use_any_write_route(admin, people, truck):
    planner = people["planner"]
    row = admin.api("POST", "/api/restrictions", json={"name": "A", **SHAPES["line"]}).json()
    for method, path, body in (
        ("POST", "/api/restrictions", {"name": "B", **SHAPES["line"]}),
        ("POST", "/api/restrictions/preview", {"geometry": LINE}),
        ("PATCH", f"/api/restrictions/{row['id']}", {"active": False}),
        ("POST", "/api/vehicle-types", {**TRUCK, "name": "mine"}),
        ("PATCH", f"/api/vehicle-types/{truck['id']}", {"height_m": 1}),
    ):
        assert planner.api(method, path, json=body).status_code == 403, path
    # The save function is no way around the rules either.
    arguments = {"restriction": {"name": "B", "shape": "line", "geom": LINE, "reason": "",
                                 "blocks_all_types": True, "active": True},
                 "vehicle_type_ids": [], "cuts": []}
    assert planner.db("POST", "rpc/save_restriction", arguments).status_code == 403
    changed = planner.db("POST", "rpc/save_restriction", {**arguments, "restriction_id": row["id"]})
    assert changed.json() is None
    assert people["anonymous"].db("POST", "rpc/save_restriction", arguments).status_code == 401
    assert saved(admin, row["id"]) == row


def test_long_lists_are_read_completely(admin, monkeypatch):
    monkeypatch.setattr("app.database.PAGE_SIZE", 2)
    for name in "ABCDE":
        admin.api("POST", "/api/restrictions", json={"name": name, **SHAPES["circle"]})
    assert [r["name"] for r in admin.api("GET", "/api/restrictions").json()] == list("EDCBA")
