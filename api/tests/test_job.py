from datetime import timedelta

import pytest
from pydantic import ValidationError
from shapely.geometry import LineString, shape

from app.routing import job as job_module
from app.routing import solve as solve_module
from app.routing.errors import RoutingError
from app.routing.exclusions import build_exclusion
from app.routing.job import run_job
from app.routing.verify import find_violations
from helpers import DAY, TALL, TYPES, job, line, rectangle
from synthetic import ISLAND_COL, at


def reasons(variant):
    return {p.ref: p.code for p in variant.unassigned}


def test_restricted_routes_avoid_everything_and_baseline_does_not(engine):
    blocked = [line(engine, (4, 5.1), (4, 5.9)), rectangle((6.2, 6.2), (7.8, 7.8))]
    result = run_job(engine, job([(4, 6.5), (4, 7.5), (8, 6.5), (6, 7.5)], start=(4, 4.5)),
                     TYPES, blocked)
    assert result.clean and result.restricted.violation_count == 0
    assert result.baseline.violation_count > 0
    assert not result.restricted.unassigned and not result.baseline.unassigned
    assert result.restricted.distance_m > result.baseline.distance_m
    assert result.tiles_date == "2027-01-01T00:00:00Z"
    # Check the geometry independently of verify.py.
    for route in result.restricted.routes:
        for restriction in blocked:
            for area in build_exclusion(restriction).shapes:
                assert not shape(route.geometry).intersects(area)


def test_problem_stops_are_reported_with_reasons(engine):
    stops = [(2, 2.5), (6.5, 7), (ISLAND_COL + 2, 1.5), (16, 5), (4, 5.45)]
    blocked = [rectangle((6.2, 6.2), (7.8, 7.8)), line(engine, (4, 5.1), (4, 5.9))]
    result = run_job(engine, job(stops), TYPES, blocked)
    assert reasons(result.restricted) == {
        "S2": "INSIDE_RESTRICTED_AREA", "S3": "UNREACHABLE",
        "S4": "NO_TRUCK_ROAD", "S5": "ON_BLOCKED_ROAD",
    }
    assert "Blocked area" in result.restricted.unassigned[0].reason
    assert reasons(result.baseline) == {"S3": "UNREACHABLE", "S4": "NO_TRUCK_ROAD"}
    assert [s.ref for s in result.restricted.routes[0].stops] == ["S1"]


def test_depot_inside_a_restricted_area(engine):
    result = run_job(engine, job([(5, 5.5)]), TYPES, [rectangle((0.5, 1.2), (1.5, 1.8))])
    assert result.restricted.unusable_vehicles[0].code == "INSIDE_RESTRICTED_AREA"
    assert reasons(result.restricted) == {"S1": "NO_VEHICLE"}
    assert len(result.baseline.routes) == 1


def test_restriction_for_one_type_only(engine):
    area = rectangle((3.2, 2.2), (4.8, 3.8), blocks_all_types=False, vehicle_type_ids=["tall"])
    mixed = job([(4, 3)], vehicles=2)
    mixed.vehicles[0].vehicle_type_id = "tall"
    result = run_job(engine, mixed, TYPES, [area])
    assert result.clean and [r.vehicle_ref for r in result.restricted.routes] == ["V2"]
    only_tall = run_job(engine, job([(4, 3)], type_id="tall"), TYPES, [area])
    assert reasons(only_tall.restricted) == {"S1": "INSIDE_RESTRICTED_AREA"}


def test_capacity_windows_and_shifts(engine):
    full = run_job(engine, job([(2, 2.5), (3, 2.5), (4, 2.5)], capacity=20), TYPES, []).restricted
    assert list(reasons(full).values()) == ["NO_ROOM"]
    heavy = run_job(engine, job([(2, 2.5)], capacity=5), TYPES, []).restricted
    assert reasons(heavy) == {"S1": "OVER_CAPACITY"}
    for hours in (-3, 12):
        window = (DAY + timedelta(hours=hours), DAY + timedelta(hours=hours + 1))
        late = run_job(engine, job([(2, 2.5)], window=window), TYPES, []).restricted
        assert reasons(late) == {"S1": "OUTSIDE_SHIFTS"}
    window = (DAY + timedelta(hours=2), DAY + timedelta(hours=3))
    ok = run_job(engine, job([(2, 2.5)], window=window), TYPES, []).restricted
    visit = ok.routes[0].stops[0]
    assert visit.arrival + timedelta(seconds=visit.wait_s) == window[0]


def test_different_start_and_end(engine):
    route = run_job(engine, job([(4, 4.5)], start=(1, 1.5), end=(9, 8.5)), TYPES,
                    []).restricted.routes[0]
    line_ = shape(route.geometry)
    assert line_.coords[0] == pytest.approx(at(1, 1.5), abs=1e-5)
    assert line_.coords[-1] == pytest.approx(at(9, 8.5), abs=1e-5)


def test_verify_finds_a_crossing():
    area = build_exclusion(rectangle((1, 1), (2, 2)))
    found = find_violations(LineString([at(0, 1.5), at(3, 1.5)]), [area])
    assert len(found) == 1 and found[0]["restriction_id"] == "area"
    assert found[0]["length_m"] == pytest.approx(500, abs=5)
    assert find_violations(LineString([at(0, 0.5), at(3, 0.5)]), [area]) == []
    # Running along the edge is not a crossing.
    assert find_violations(LineString([at(0, 1), at(3, 1)]), [area]) == []


def test_job_is_flagged_if_the_engine_ignores_a_restriction(engine, monkeypatch):
    monkeypatch.setattr(job_module, "to_exclude_polygons", lambda _: [])
    result = run_job(engine, job([(4, 7.5)], start=(4, 4.5)), TYPES,
                     [line(engine, (4, 5.1), (4, 5.9))])
    assert not result.clean and result.restricted.violation_count > 0


def test_solution_using_an_unreachable_pair_is_rejected(engine, monkeypatch):
    # Pretend any finite time is unreachable, so the solver's answer must be refused.
    monkeypatch.setattr(solve_module, "UNREACHABLE", 1)
    with pytest.raises(RoutingError) as error:
        run_job(engine, job([(4, 4.5)]), TYPES, [])
    assert error.value.code == "SOLUTION_REJECTED"


def test_stop_on_the_low_bridge_does_not_break_the_job(engine):
    result = run_job(engine, job([(5, 5.4), (3, 3.5)], type_id="tall"), TYPES, [])
    assert reasons(result.restricted) == {"S1": "ROAD_LIMIT"}
    assert [s.ref for s in result.restricted.routes[0].stops] == ["S2"]


def test_depot_on_a_blocked_segment(engine):
    # Valhalla may ignore a block on the segment a trip starts from.
    blocked = [line(engine, (4, 5.1), (4, 5.9))]
    result = run_job(engine, job([(4, 6.5)], start=(4, 5.2)), TYPES, blocked)
    assert result.restricted.unusable_vehicles[0].code == "ON_BLOCKED_ROAD"
    assert "Blocked road" in result.restricted.unusable_vehicles[0].reason


def test_stops_at_the_junctions_of_a_blocked_segment(engine):
    blocked = [line(engine, (4, 5.1), (4, 5.9))]
    result = run_job(engine, job([(4, 6)], start=(4, 5)), TYPES, blocked)
    assert result.clean and not result.restricted.unassigned
    assert result.restricted.distance_m > 2 * result.baseline.distance_m


def test_replans_when_a_leg_cannot_be_driven(engine, monkeypatch):
    # Hide the bridge limit from the pre-check, so the route call finds it.
    monkeypatch.setattr(job_module, "road_problems", lambda _e, points, *_: [None] * len(points))
    # Valhalla refuses this only on short legs, so start right next to the bridge.
    result = run_job(engine, job([(5, 5.4)], type_id="tall", start=(5, 4.6)), TYPES, [])
    assert reasons(result.restricted) == {"S1": "UNREACHABLE"}
    assert not result.restricted.routes


def test_unknown_vehicle_type(engine):
    with pytest.raises(RoutingError) as error:
        run_job(engine, job([(4, 4.5)], type_id="gone"), [TALL], [])
    assert error.value.code == "UNKNOWN_VEHICLE_TYPE"


def test_duplicate_refs_are_refused():
    base = job([(1, 1), (2, 2)]).model_dump()
    base["stops"][1]["ref"] = "S1"
    with pytest.raises(ValidationError, match="duplicate stop ref: S1"):
        type(job([(1, 1)])).model_validate(base)
