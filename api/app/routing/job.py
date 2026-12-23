"""Run one job: with restrictions, and again without them for comparison."""
from __future__ import annotations

import time
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel
from shapely.geometry import LineString, Point
from valhalla import ValhallaError

from .engine import MAX_ROUTE_LOCATIONS, Engine, location, truck_costing
from .errors import RoutingError
from .exclusions import (
    Exclusion,
    applies,
    build_exclusion,
    decode_polyline6,
    near_job,
    to_exclude_polygons,
)
from .matrix import UNREACHABLE, build_matrix, road_problems
from .models import Job, LonLat, Restriction, VehicleType
from .solve import Matrices, PlannedRoute, solve
from .verify import find_violations


class RouteStop(BaseModel):
    ref: str
    arrival: datetime
    wait_s: int  # until the stop's time window opens


class RouteResult(BaseModel):
    vehicle_ref: str
    stops: list[RouteStop]
    geometry: dict[str, Any]  # GeoJSON LineString
    distance_m: int
    duration_s: int  # driving time, without service or waiting
    violations: list[dict[str, Any]]


class Problem(BaseModel):
    """Why a stop was left out, or why a vehicle could not be used."""

    ref: str
    code: str
    reason: str


class VariantResult(BaseModel):
    variant: Literal["restricted", "baseline"]
    routes: list[RouteResult]
    unassigned: list[Problem]
    unusable_vehicles: list[Problem]
    distance_m: int
    duration_s: int
    # restricted: the job is flagged unless this is 0.
    # baseline: how often the unrestricted plan would have broken a restriction.
    violation_count: int


class JobResult(BaseModel):
    tiles_date: str | None
    clean: bool
    restricted: VariantResult
    baseline: VariantResult
    timings_s: dict[str, float]


# How often to re-plan after finding a leg that cannot really be driven.
MAX_REPLANS = 5


class LegsNotDrivable(Exception):
    """Pairs of points the matrix called reachable but that have no route."""

    def __init__(self, pairs: list[tuple[LonLat, LonLat]]) -> None:
        self.pairs = pairs


def _areas_containing(point: LonLat, exclusions: list[Exclusion]) -> list[str]:
    p = Point(point)
    return [e.name for e in exclusions if not e.is_line and any(s.intersects(p) for s in e.shapes)]


def _route(
    engine: Engine, job: Job, plan: PlannedRoute, vehicle_type: VehicleType, exclude: list
) -> tuple[LineString, int, int]:
    """Road geometry, metres and driving seconds for one vehicle."""
    vehicle = job.vehicles[plan.vehicle]
    points = [vehicle.start, *(job.stops[s].location for s in plan.stops), vehicle.end]
    if len(points) > MAX_ROUTE_LOCATIONS:
        raise RoutingError(
            "TOO_MANY_STOPS",
            f"Vehicle {vehicle.ref} has {len(plan.stops)} stops. Add vehicles or split the job.",
        )

    def drive(through: list[LonLat]) -> dict[str, Any]:
        request = {
            "locations": [location(p, type="break") for p in through],
            "exclude_polygons": exclude,
            "units": "kilometers",
            "directions_type": "none",
            **truck_costing(vehicle_type),
        }
        return engine.call("route", request)["trip"]

    try:
        trip = drive(points)
    except ValhallaError as exc:
        broken = []
        for leg in zip(points, points[1:], strict=False):
            try:
                drive(list(leg))
            except ValhallaError:
                broken.append(leg)
        if broken:
            raise LegsNotDrivable(broken) from exc
        raise RoutingError(
            "ROUTING_FAILED", f"Could not draw the route for vehicle {vehicle.ref}: {exc}"
        ) from exc
    coords = [p for leg in trip["legs"] for p in decode_polyline6(leg["shape"])]
    if len(coords) == 1:
        coords *= 2
    summary = trip["summary"]
    return LineString(coords), round(summary["length"] * 1000), round(summary["time"])


def _run_variant(
    engine: Engine,
    job: Job,
    vehicle_types: dict[str, VehicleType],
    exclusions: dict[str, list[Exclusion]],
    variant: Literal["restricted", "baseline"],
    timings: dict[str, float],
) -> VariantResult:
    """`exclusions` holds every restriction in force for each vehicle type."""

    def timed(step: str, started: float) -> None:
        key = f"{variant}_{step}"
        timings[key] = round(timings.get(key, 0) + time.perf_counter() - started, 3)

    points = list(dict.fromkeys(job.points))
    index = {p: i for i, p in enumerate(points)}
    avoided = {
        t: near_job(items, points) if variant == "restricted" else []
        for t, items in exclusions.items()
    }
    rings = {t: to_exclude_polygons(items) for t, items in avoided.items()}

    started = time.perf_counter()
    matrices: Matrices = {}
    problems: dict[str, list[tuple[str, str] | None]] = {}
    for type_id in exclusions:
        found = road_problems(engine, points, vehicle_types[type_id], avoided[type_id])
        for i, point in enumerate(points):
            inside = _areas_containing(point, avoided[type_id])
            if inside:
                found[i] = (
                    "INSIDE_RESTRICTED_AREA", f"Inside restricted area: {', '.join(inside)}."
                )
        problems[type_id] = found
        open_points = [problem is None for problem in found]
        matrices[type_id] = build_matrix(
            engine, points, vehicle_types[type_id], rings[type_id], open_points
        )
    timed("matrix", started)

    unusable = []
    vehicle_indices = []
    for v, vehicle in enumerate(job.vehicles):
        found = [
            (label, problems[vehicle.vehicle_type_id][index[p]])
            for label, p in (("Start", vehicle.start), ("End", vehicle.end))
        ]
        bad = [(label, problem) for label, problem in found if problem]
        if bad:
            label, (code, reason) = bad[0]
            unusable.append(Problem(ref=vehicle.ref, code=code, reason=f"{label} point: {reason}"))
        else:
            vehicle_indices.append(v)

    unassigned: list[Problem] = []
    stop_indices = []
    for s, stop in enumerate(job.stops):
        problem = _stop_problem(job, s, vehicle_indices, index, problems, matrices, avoided)
        if problem:
            unassigned.append(Problem(ref=stop.ref, code=problem[0], reason=problem[1]))
        else:
            stop_indices.append(s)

    vehicle_positions = {
        v: (index[job.vehicles[v].start], index[job.vehicles[v].end]) for v in vehicle_indices
    }
    stop_positions = {s: index[job.stops[s].location] for s in stop_indices}
    broken_points: set[LonLat] = set()
    for _ in range(MAX_REPLANS + 1):
        started = time.perf_counter()
        plans, left_out = solve(
            job, matrices, vehicle_indices, stop_indices, vehicle_positions, stop_positions
        )
        timed("solve", started)

        started = time.perf_counter()
        routes = []
        replan = False
        for plan in plans:
            vehicle = job.vehicles[plan.vehicle]
            type_id = vehicle.vehicle_type_id
            try:
                line, metres, seconds = _route(
                    engine, job, plan, vehicle_types[type_id], rings[type_id]
                )
            except LegsNotDrivable as exc:
                replan = True
                for a, b in exc.pairs:
                    broken_points |= {a, b}
                    for matrix in matrices[type_id]:
                        matrix[index[a], index[b]] = UNREACHABLE
                continue
            routes.append(
                RouteResult(
                    vehicle_ref=vehicle.ref,
                    stops=[
                        RouteStop(ref=job.stops[s].ref, arrival=arrival, wait_s=wait)
                        for s, arrival, wait in zip(
                            plan.stops, plan.arrivals, plan.waits_s, strict=True
                        )
                    ],
                    geometry={"type": "LineString", "coordinates": [list(c) for c in line.coords]},
                    distance_m=metres,
                    duration_s=seconds,
                    # Checked against every restriction in force, not only the
                    # nearby ones sent to Valhalla.
                    violations=find_violations(line, exclusions[type_id]),
                )
            )
        timed("geometry", started)
        if not replan:
            break
    else:
        raise RoutingError(
            "ROUTING_FAILED",
            "Some stops cannot be connected by road. Check the stops near the listed points.",
            points=sorted(broken_points),
        )
    for s in left_out:
        code, reason = (
            ("UNREACHABLE", "No drivable road connection to this stop could be found.")
            if job.stops[s].location in broken_points
            else _left_out_reason(job, s, vehicle_indices)
        )
        unassigned.append(Problem(ref=job.stops[s].ref, code=code, reason=reason))

    return VariantResult(
        variant=variant,
        routes=routes,
        unassigned=unassigned,
        unusable_vehicles=unusable,
        distance_m=sum(r.distance_m for r in routes),
        duration_s=sum(r.duration_s for r in routes),
        violation_count=sum(len(r.violations) for r in routes),
    )


def _stop_problem(
    job: Job,
    s: int,
    vehicle_indices: list[int],
    index: dict[LonLat, int],
    problems: dict[str, list[tuple[str, str] | None]],
    matrices: Matrices,
    avoided: dict[str, list[Exclusion]],
) -> tuple[str, str] | None:
    """None if at least one vehicle can reach the stop and get back."""
    if not vehicle_indices:
        return "NO_VEHICLE", "No vehicle can be used. See the vehicle problems."
    stop = index[job.stops[s].location]
    found: list[tuple[str, str]] = []
    for v in vehicle_indices:
        vehicle = job.vehicles[v]
        type_id = vehicle.vehicle_type_id
        problem = problems[type_id][stop]
        if problem is None:
            seconds = matrices[type_id][0]
            out = seconds[index[vehicle.start], stop] < UNREACHABLE
            back = seconds[stop, index[vehicle.end]] < UNREACHABLE
            if out and back:
                return None
            what = "The truck cannot reach this stop" if not out else (
                "The truck cannot get back from this stop"
            )
            cause = " with the current restrictions." if avoided[type_id] else " by road."
            problem = ("UNREACHABLE", what + cause)
        found.append(problem)
    return found[0]


def _left_out_reason(job: Job, s: int, vehicle_indices: list[int]) -> tuple[str, str]:
    stop = job.stops[s]
    vehicles = [job.vehicles[v] for v in vehicle_indices]
    largest = max((v.capacity for v in vehicles), default=0)
    if stop.demand > largest:
        return (
            "OVER_CAPACITY",
            f"Demand {stop.demand} is more than the largest usable vehicle holds ({largest}).",
        )
    if stop.window and not any(
        stop.window[0] <= v.shift[1] and stop.window[1] >= v.shift[0] for v in vehicles
    ):
        return "OUTSIDE_SHIFTS", "The time window is outside every vehicle's shift."
    return (
        "NO_ROOM",
        "Does not fit in any vehicle's remaining capacity, shift or the stop's time window.",
    )


def _explain_cut_off_depot(job: Job, restricted: VariantResult, baseline: VariantResult) -> None:
    """When no stop can be reached, but could be without restrictions, blame the depot's roads."""
    def unreachable(plan: VariantResult) -> set[str]:
        return {p.ref for p in plan.unassigned if p.code == "UNREACHABLE"}

    lost = unreachable(restricted)
    if len(job.stops) > 1 and len(lost) == len(job.stops) and not unreachable(baseline):
        for problem in restricted.unassigned:
            problem.code = "DEPOT_CUT_OFF"
            problem.reason = (
                "The restrictions close every way between the depot and the stops. Move the depot, "
                "or change the restriction next to it."
            )


def run_job(
    engine: Engine,
    job: Job,
    vehicle_types: list[VehicleType],
    restrictions: list[Restriction],
) -> JobResult:
    types = {t.id: t for t in vehicle_types}
    used = list(dict.fromkeys(v.vehicle_type_id for v in job.vehicles))
    missing = [t for t in used if t not in types]
    if missing:
        raise RoutingError(
            "UNKNOWN_VEHICLE_TYPE",
            "A vehicle uses a vehicle type that does not exist or is inactive.",
            vehicle_type_ids=missing,
        )
    exclusions = {
        t: [build_exclusion(r) for r in restrictions if applies(r, t, job.horizon)] for t in used
    }
    timings: dict[str, float] = {}
    restricted = _run_variant(engine, job, types, exclusions, "restricted", timings)
    baseline = _run_variant(engine, job, types, exclusions, "baseline", timings)
    _explain_cut_off_depot(job, restricted, baseline)
    return JobResult(
        tiles_date=engine.tiles_date,
        clean=restricted.violation_count == 0,
        restricted=restricted,
        baseline=baseline,
        timings_s=timings,
    )
