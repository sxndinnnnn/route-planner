"""Assign stops to vehicles with VROOM, using our own truck matrices."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

import numpy as np
import vroom

from .errors import RoutingError
from .matrix import UNREACHABLE
from .models import Job

EXPLORATION_LEVEL = 5
SOLVER_THREADS = 4
SOLVER_TIMEOUT = timedelta(seconds=60)

Matrices = dict[str, tuple[np.ndarray, np.ndarray]]


@dataclass(frozen=True)
class PlannedRoute:
    vehicle: int  # index into job.vehicles
    stops: list[int]  # indices into job.stops, in visiting order
    arrivals: list[datetime]
    waits_s: list[int]  # waiting for the stop's window to open


def solve(
    job: Job,
    matrices: Matrices,
    vehicle_indices: list[int],
    stop_indices: list[int],
    locate_vehicle: dict[int, tuple[int, int]],
    locate_stop: dict[int, int],
) -> tuple[list[PlannedRoute], list[int]]:
    """Returns the routes and the stops VROOM left out.

    `matrices` is keyed by vehicle type id. `locate_*` give matrix positions.
    """
    if not vehicle_indices or not stop_indices:
        return [], list(stop_indices)

    epoch = job.horizon[0]

    def seconds(moment: datetime) -> int:
        return int((moment - epoch).total_seconds())

    problem = vroom.Input()
    for type_id, (durations, distances) in matrices.items():
        problem.set_durations_matrix(type_id, durations)
        problem.set_distances_matrix(type_id, distances)
    for v in vehicle_indices:
        vehicle = job.vehicles[v]
        start, end = locate_vehicle[v]
        problem.add_vehicle(
            vroom.Vehicle(
                v,
                start=start,
                end=end,
                profile=vehicle.vehicle_type_id,
                capacity=[vehicle.capacity],
                time_window=(seconds(vehicle.shift[0]), seconds(vehicle.shift[1])),
            )
        )
    added = 0
    for s in stop_indices:
        stop = job.stops[s]
        windows = []
        if stop.window:
            if stop.window[1] < epoch:
                continue  # closes before any shift begins
            windows = [(max(0, seconds(stop.window[0])), seconds(stop.window[1]))]
        problem.add_job(
            vroom.Job(
                s,
                location=locate_stop[s],
                default_service=stop.service_s,
                delivery=[stop.demand],
                time_windows=windows,
            )
        )
        added += 1
    if not added:
        return [], list(stop_indices)

    solution = problem.solve(
        exploration_level=EXPLORATION_LEVEL, nb_threads=SOLVER_THREADS, timeout=SOLVER_TIMEOUT
    )

    routes = []
    steps = solution.routes
    for v, group in steps.groupby("vehicle_id", sort=True):
        visits = group[group["type"] == "job"]
        if visits.empty:
            continue
        durations = matrices[job.vehicles[int(v)].vehicle_type_id][0]
        path = [int(i) for i in group["location_index"]]
        if any(durations[a, b] >= UNREACHABLE for a, b in zip(path, path[1:], strict=False)):
            raise RoutingError(
                "SOLUTION_REJECTED",
                "The optimizer returned a route over a road connection that does not exist.",
                vehicle=job.vehicles[int(v)].ref,
            )
        routes.append(
            PlannedRoute(
                vehicle=int(v),
                stops=[int(i) for i in visits["id"]],
                arrivals=[epoch + timedelta(seconds=int(t)) for t in visits["arrival"]],
                waits_s=[int(w) for w in visits["waiting_time"]],
            )
        )
    visited = {s for route in routes for s in route.stops}
    return routes, [s for s in stop_indices if s not in visited]
