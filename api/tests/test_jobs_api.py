"""Running a job through the API and reading it back, against the local Supabase."""
import json
import logging
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

from app.routers import jobs
from app.routing.errors import RoutingError
from local_supabase import sql
from synthetic import ISLAND_COL, at

pytestmark = pytest.mark.usefixtures("roads")

SHIFT = ["2027-01-05T08:00:00+05:30", "2027-01-05T18:00:00+05:30"]


def body(truck, stops, depot=(1, 1.5), vehicles=1, **vehicle):
    return {
        "vehicles": [{"ref": f"V{i + 1}", "vehicle_type_id": truck["id"], "capacity": 100,
                      "start": at(*depot), "end": at(*depot), "shift": SHIFT, **vehicle}
                     for i in range(vehicles)],
        "stops": [{"ref": f"S{i + 1}", "location": at(*p), "demand": 10, "service_s": 60}
                  for i, p in enumerate(stops)],
    }


@pytest.fixture(autouse=True)
def fresh_limit(supabase):
    sql(supabase, "delete from job_runs")


def block_area(admin, a, b, **extra):
    ring = [at(a[0], a[1]), at(b[0], a[1]), at(b[0], b[1]), at(a[0], b[1]), at(a[0], a[1])]
    made = admin.api("POST", "/api/restrictions", json={
        "name": "Market", "shape": "polygon",
        "geometry": {"type": "Polygon", "coordinates": [ring]}, **extra})
    assert made.status_code == 201, made.text


def block_road(admin, *points, **extra):
    made = admin.api("POST", "/api/restrictions", json={
        "name": "Narrow road", "shape": "line",
        "geometry": {"type": "LineString", "coordinates": [at(*p) for p in points]}, **extra})
    assert made.status_code == 201, made.text


def test_a_planners_job_is_clean_and_reports_the_blocked_stop(admin, people, truck):
    block_area(admin, (3.6, 3.6), (4.4, 4.4))
    block_road(admin, (2, 1), (2, 2))
    planner = people["planner"]
    made = planner.api("POST", "/api/optimize", json=body(truck, [(3, 1.5), (4, 4), (6, 7.5)]))
    assert made.status_code == 201, made.text
    job = made.json()

    assert job["status"] == "done"
    safe = [r for r in job["routes"] if r["variant"] == "restricted"]
    free = [r for r in job["routes"] if r["variant"] == "baseline"]
    assert [r["violations"] for r in safe] == [[]]
    assert {s["ref"] for r in safe for s in r["stops"]} == {"S1", "S3"}
    assert {s["ref"] for r in free for s in r["stops"]} == {"S1", "S2", "S3"}
    assert job["summary"]["baseline"]["violation_count"] >= 1
    assert [(s["ref"], s["status"], s["unassigned_reason"]) for s in job["stops"]] == [
        ("S1", "assigned", None),
        ("S2", "unassigned", "Inside restricted area: Market."),
        ("S3", "assigned", None),
    ]
    assert {r["name"] for r in job["restrictions_snapshot"]} == {"Market", "Narrow road"}

    # Colleagues can read it, and it does not change when the restrictions do.
    for row in admin.api("GET", "/api/restrictions").json():
        admin.api("DELETE", f"/api/restrictions/{row['id']}")
    assert admin.api("GET", f"/api/jobs/{job['id']}").json() == job
    listed = next(j for j in admin.api("GET", "/api/jobs").json() if j["id"] == job["id"])
    assert listed["stops"] == [{"count": 3}]
    assert len(listed["unassigned"]) == 1
    assert listed["distance_m"] == job["summary"]["restricted"]["distance_m"]


def test_only_restrictions_in_force_are_used(admin, truck):
    other = admin.api("POST", "/api/vehicle-types", json={
        "name": f"Other {truck['name']}", "height_m": 2, "width_m": 2, "length_m": 5,
        "weight_t": 3}).json()
    area = ((3.6, 3.6), (4.4, 4.4))
    block_area(admin, *area, active=False)
    block_area(admin, *area, valid_to="2027-01-04T00:00:00+05:30")
    block_area(admin, *area, blocks_all_types=False, vehicle_type_ids=[other["id"]])
    job = admin.api("POST", "/api/optimize", json=body(truck, [(4, 4)])).json()
    assert job["restrictions_snapshot"] == []
    assert job["stops"][0]["status"] == "assigned"


def test_a_violation_flags_the_job(admin, truck, monkeypatch):
    found = {"restriction_id": "x", "restriction_name": "X", "location": at(1, 1), "length_m": 5}
    monkeypatch.setattr("app.routing.job.find_violations", lambda *_: [found])
    job = admin.api("POST", "/api/optimize", json=body(truck, [(3, 1.5)])).json()
    assert job["status"] == "flagged"
    assert job["routes"][0]["violations"] == [found]


def test_every_stop_unreachable_still_saves(admin, truck):
    job = admin.api("POST", "/api/optimize", json=body(truck, [(ISLAND_COL + 1, 1.5)])).json()
    assert (job["status"], job["routes"]) == ("done", [])
    assert "cannot reach" in job["stops"][0]["unassigned_reason"]


def test_a_depot_sealed_in_by_restrictions_is_named_as_the_cause(admin, truck):
    # The depot's own road stays open, but all three roads that lead on from it are blocked.
    for col, row in ((0.5, 0), (0.5, 1), (0, 1.5)):
        block_area(admin, (col - 0.1, row - 0.1), (col + 0.1, row + 0.1))
    job = admin.api("POST", "/api/optimize", json=body(
        truck, [(4, 4), (6, 6)], depot=(0, 0.5))).json()
    assert job["summary"]["baseline"]["unassigned"] == []
    assert all("Move the depot" in stop["unassigned_reason"] for stop in job["stops"])


def test_a_failed_run_is_kept_with_its_error(admin, truck, monkeypatch):
    def fail(*_):
        raise RoutingError("ROUTING_FAILED", "Could not draw the route.")
    monkeypatch.setattr(jobs, "run_job", fail)
    answer = admin.api("POST", "/api/optimize", json=body(truck, [(3, 1.5)]))
    assert (answer.status_code, answer.json()["code"]) == (422, "ROUTING_FAILED")
    job = admin.api("GET", f"/api/jobs/{answer.json()['details']['job_id']}").json()
    assert (job["status"], job["error"], job["routes"]) == (
        "failed", "Could not draw the route.", [])


def test_blocked_roads_from_old_road_data_stop_the_job(admin, truck, monkeypatch):
    block_road(admin, (2, 1), (2, 2))
    monkeypatch.setattr("app.routing.engine.Engine.tiles_date", "2027-02-01T00:00:00Z")
    answer = admin.api("POST", "/api/optimize", json=body(truck, [(3, 1.5)]))
    assert (answer.status_code, answer.json()["code"]) == (409, "RESTRICTIONS_OUTDATED")
    assert "Narrow road" in answer.json()["message"]


def test_bad_jobs_are_refused_with_a_reason(admin, truck):
    def refuse(job):
        answer = admin.api("POST", "/api/optimize", json=job)
        assert answer.status_code == 422, answer.text
        return answer.json()

    stop = (3, 1.5)
    assert refuse(body(truck, [stop] * (jobs.MAX_STOPS + 1)))["code"] == "JOB_TOO_LARGE"
    many = body(truck, [stop] * 150, vehicles=4)
    for i, vehicle in enumerate(many["vehicles"]):
        vehicle["vehicle_type_id"] = f"type {i}"
    assert "4 truck types it can have up to 141 stops" in refuse(many)["message"]
    assert "V1" in refuse(body(truck, [stop], vehicle_type_id="nope"))["message"]
    admin.api("PATCH", f"/api/vehicle-types/{truck['id']}", json={"active": False})
    assert refuse(body(truck, [stop]))["code"] == "UNKNOWN_VEHICLE_TYPE"
    assert "shift must end" in str(refuse(body(truck, [stop], shift=SHIFT[::-1])))


def test_who_can_run_and_read_jobs(admin, people, truck):
    assert people["anonymous"].api("GET", "/api/jobs").status_code == 401
    assert people["removed"].api("POST", "/api/optimize", json=body(truck, [(3, 1.5)])
                                 ).status_code == 403
    args = {"job": {"status": "done", "input": {}, "restrictions_snapshot": []},
            "stops": [], "routes": []}
    for name in ("anonymous", "removed"):
        assert people[name].db("POST", "rpc/save_job", args).status_code in (401, 403)
    missing = "00000000-0000-4000-8000-000000000000"
    assert admin.api("GET", f"/api/jobs/{missing}").status_code == 404


def test_job_starts_are_limited_per_person(admin, people, truck, supabase):
    planner = people["planner"]
    with ThreadPoolExecutor(12) as pool:  # all at once, to try to slip past the count
        waits = list(pool.map(
            lambda _: planner.db("POST", "rpc/start_job_run", {}).json(), range(12)))
    assert waits.count(0) == 10
    answer = planner.api("POST", "/api/optimize", json=body(truck, [(3, 1.5)]))
    assert (answer.status_code, answer.json()["code"]) == (429, "TOO_MANY_JOBS")
    assert 0 < int(answer.headers["Retry-After"]) <= 600
    assert admin.api("POST", "/api/optimize", json=body(truck, [(3, 1.5)])).status_code == 201

    # Nobody can clear or backdate their own count.
    assert planner.db("DELETE", "job_runs", user_id=f"eq.{planner.id}").json() == []
    assert planner.db("POST", "job_runs", {"created_at": "2020-01-01T00:00:00Z"}
                      ).status_code == 403
    assert people["removed"].db("POST", "rpc/start_job_run", {}).status_code == 403
    sql(supabase, "update job_runs set created_at = now() - interval '11 minutes'")
    assert planner.db("POST", "rpc/start_job_run", {}).json() == 0


def test_the_log_has_sizes_and_timings_but_no_personal_details(admin, truck, caplog):
    logger = logging.getLogger("route_planner")
    logger.addHandler(caplog.handler)
    try:
        answer = admin.api("POST", "/api/optimize", json=body(truck, [(3, 1.5)]))
        admin.api("GET", f"/api/jobs/{answer.json()['id']}")
    finally:
        logger.removeHandler(caplog.handler)
    lines = [json.loads(r.message) for r in caplog.records if r.name == "route_planner"]
    assert (lines[0]["stops"], lines[0]["job_status"], lines[0]["user"]) == (1, "done", admin.id)
    assert lines[0]["request_id"] == answer.headers["X-Request-Id"]
    assert lines[1]["path"] == "/api/jobs/{job_id}"
    assert not any(secret in caplog.text for secret in ("@example.com", admin.token, "79.9"))


def test_a_crash_gives_a_code_to_look_up(admin, truck, monkeypatch):
    def crash(*_):
        raise RuntimeError("secret detail")
    monkeypatch.setattr(jobs, "run_job", crash)
    from app.main import app
    answer = TestClient(app, raise_server_exceptions=False).post(
        "/api/optimize", json=body(truck, [(3, 1.5)]),
        headers={"Authorization": f"Bearer {admin.token}"})
    assert (answer.status_code, answer.json()["code"]) == (500, "SERVER_ERROR")
    assert answer.json()["details"]["request_id"] in answer.json()["message"]
    assert "secret detail" not in answer.text
