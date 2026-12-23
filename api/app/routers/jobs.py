"""Running jobs, and reading the saved ones."""
from __future__ import annotations

import math
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Request

from ..auth import CurrentUser, User
from ..errors import ApiError
from ..logs import note
from ..routing.engine import get_engine
from ..routing.errors import RoutingError
from ..routing.exclusions import applies
from ..routing.job import JobResult, VariantResult, run_job
from ..routing.models import Job, Restriction, VehicleType
from .restrictions import all_restrictions

router = APIRouter(prefix="/api")

# One request has 300 s. The road matrix takes nearly all of it: it is made once per truck
# type and grows with the square of the stops. 200 stops and one type measured 93 s.
MAX_STOPS = 200
MAX_STOPS_SQUARED_TIMES_TYPES = 2 * MAX_STOPS**2
MAX_VEHICLES = 50
LATEST_JOBS = 100


@router.post("/optimize", status_code=201)
def optimize(job: Job, user: CurrentUser, request: Request) -> dict[str, Any]:
    """Plan the job with the restrictions, and without them to compare. Then save it."""
    note(request, stops=len(job.stops), trucks=len(job.vehicles))
    _check_size(job)
    engine = get_engine()
    types = _vehicle_types(user, job)
    restrictions = _restrictions_in_force(user, job)
    record = {
        "input": job.model_dump(mode="json"),
        "restrictions_snapshot": [r.model_dump(mode="json") for r in restrictions],
        "tiles_date": engine.tiles_date,
    }
    _start_run(user)
    try:
        result = run_job(engine, job, types, restrictions)
    except RoutingError as exc:
        failed = {**record, "status": "failed", "error": exc.message}
        job_id = user.db.call("save_job", {"job": failed, "stops": [], "routes": []})
        raise RoutingError(exc.code, exc.message, **exc.details, job_id=job_id) from exc
    status = "done" if result.clean else "flagged"
    note(request, job_status=status, restrictions=len(restrictions), timings_s=result.timings_s)
    job_id = user.db.call("save_job", {
        "job": {**record, "status": status, "summary": _summary(result)},
        "stops": _stop_rows(job, result.restricted),
        "routes": _route_rows(result.restricted) + _route_rows(result.baseline),
    })
    return _get(user, job_id)


@router.get("/jobs")
def list_jobs(user: CurrentUser) -> list[dict[str, Any]]:
    """The latest jobs, without their routes."""
    return user.db.request("GET", "jobs", {
        "select": "id,created_at,status,error,stops:job_stops(count),"
                  "shift_start:input->vehicles->0->shift->>0,"
                  "unassigned:summary->restricted->unassigned,"
                  "distance_m:summary->restricted->distance_m,"
                  "duration_s:summary->restricted->duration_s",
        "order": "created_at.desc,id",
        "limit": str(LATEST_JOBS),
    })


@router.get("/jobs/{job_id}")
def get_job(job_id: UUID, user: CurrentUser) -> dict[str, Any]:
    return _get(user, job_id)


def _get(user: User, job_id: UUID | str) -> dict[str, Any]:
    rows = user.db.request("GET", "jobs", {
        "id": f"eq.{job_id}",
        "select": "id,created_at,status,error,tiles_date,input,restrictions_snapshot,summary",
    })
    if not rows:
        raise ApiError(404, "NOT_FOUND", "This job does not exist.")
    job = rows[0]
    of_job = {"job_id": f"eq.{job_id}"}
    stops = {s["ref"]: s for s in user.db.select_all("job_stops", {
        **of_job, "order": "id", "select": "ref,lat,lon,demand,service_s,window_start,window_end,"
                                           "status,unassigned_reason"})}
    routes = user.db.select_all("job_routes", {
        **of_job, "order": "id", "select": "variant,vehicle_ref,stops:stop_order,geometry:geom,"
                                           "distance_m,duration_s,violations"})
    position = {v["ref"]: i for i, v in enumerate(job["input"]["vehicles"])}
    routes.sort(key=lambda r: position[r["vehicle_ref"]])
    return {
        **job,
        "stops": [stops[s["ref"]] for s in job["input"]["stops"] if s["ref"] in stops],
        "routes": routes,
    }


def _check_size(job: Job) -> None:
    types = len({v.vehicle_type_id for v in job.vehicles})
    most = min(MAX_STOPS, math.isqrt(MAX_STOPS_SQUARED_TIMES_TYPES // types))
    if len(job.vehicles) > MAX_VEHICLES or len(job.stops) > most:
        raise ApiError(
            422, "JOB_TOO_LARGE",
            f"This job is too large to finish in time. With {types} truck type"
            f"{'' if types == 1 else 's'} it can have up to {most} stops, and never more than "
            f"{MAX_VEHICLES} trucks. Split it into smaller jobs.",
        )


def _start_run(user: User) -> None:
    """Jobs keep a whole processor busy, so each person can only start so many."""
    wait_s = user.db.call("start_job_run", {})
    if wait_s:
        minutes = math.ceil(wait_s / 60)
        raise ApiError(
            429, "TOO_MANY_JOBS",
            "You have started many jobs in a short time. Try again in "
            f"{minutes} minute{'' if minutes == 1 else 's'}.", retry_after_s=wait_s,
        )


def _vehicle_types(user: User, job: Job) -> list[VehicleType]:
    rows = user.db.select_all("vehicle_types", {
        "active": "is.true", "order": "id", "select": "id,name,height_m,width_m,length_m,weight_t"})
    known = {row["id"] for row in rows}
    unknown = [v.ref for v in job.vehicles if v.vehicle_type_id not in known]
    if unknown:
        raise ApiError(
            422, "UNKNOWN_VEHICLE_TYPE",
            f"The truck type is missing or switched off for: {', '.join(unknown)}.",
        )
    return [VehicleType(**row) for row in rows]


def _restrictions_in_force(user: User, job: Job) -> list[Restriction]:
    types = {v.vehicle_type_id for v in job.vehicles}
    in_force = []
    outdated = []
    for row in all_restrictions(user):
        restriction = Restriction(**{name: row[name] for name in Restriction.model_fields})
        if any(applies(restriction, t, job.horizon) for t in types):
            in_force.append(restriction)
            if row["cuts_outdated"]:
                outdated.append(restriction.name)
    if outdated:
        # Old cuts can miss the road they were made for, so the plan could not be trusted.
        raise ApiError(
            409, "RESTRICTIONS_OUTDATED",
            "The road data has changed, so these blocked roads must be checked first: "
            f"{', '.join(outdated)}. An admin can open each one on the Restrictions page, choose "
            "Edit, then Save.",
        )
    return in_force


def _summary(result: JobResult) -> dict[str, Any]:
    def totals(variant: VariantResult) -> dict[str, Any]:
        return variant.model_dump(mode="json", exclude={"routes", "variant"})

    return {
        "restricted": totals(result.restricted),
        "baseline": totals(result.baseline),
        "timings_s": result.timings_s,
    }


def _stop_rows(job: Job, plan: VariantResult) -> list[dict[str, Any]]:
    reasons = {problem.ref: problem.reason for problem in plan.unassigned}
    rows = []
    for stop in job.stops:
        start, end = stop.window or (None, None)
        rows.append({
            "ref": stop.ref, "lon": stop.location[0], "lat": stop.location[1],
            "demand": stop.demand, "service_s": stop.service_s,
            "window_start": start and start.isoformat(), "window_end": end and end.isoformat(),
            "status": "unassigned" if stop.ref in reasons else "assigned",
            "unassigned_reason": reasons.get(stop.ref),
        })
    return rows


def _route_rows(plan: VariantResult) -> list[dict[str, Any]]:
    return [
        {
            "variant": plan.variant, "vehicle_ref": route.vehicle_ref,
            "stop_order": [stop.model_dump(mode="json") for stop in route.stops],
            "geom": route.geometry, "distance_m": route.distance_m,
            "duration_s": route.duration_s, "violations": route.violations,
        }
        for route in plan.routes
    ]
