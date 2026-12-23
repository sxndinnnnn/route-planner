"""Truck travel times and distances between all points of a job."""
from __future__ import annotations

import math
from collections.abc import Sequence
from typing import Any

import numpy as np
from shapely.geometry import LineString
from valhalla import ValhallaError

from .engine import (
    MAX_MATRIX_PAIRS_PER_REQUEST,
    MAX_SNAP_DISTANCE_M,
    Engine,
    location,
    truck_costing,
)
from .errors import RoutingError
from .exclusions import Exclusion, decode_polyline6
from .models import LonLat, VehicleType

# Seconds or metres given to pairs with no route. It is over 300 days, so no
# shift can absorb it, yet small enough that VROOM's sums cannot overflow.
UNREACHABLE = 30_000_000

BLOCK = math.isqrt(MAX_MATRIX_PAIRS_PER_REQUEST)

Rings = list[list[list[float]]]


NO_ROAD = (
    "NO_TRUCK_ROAD",
    f"No road this truck may use within {MAX_SNAP_DISTANCE_M} m. Check the coordinates.",
)
_LIMITS = {  # Valhalla's name -> (truck option, word, unit)
    "max_height": ("height", "height", "m"),
    "max_width": ("width", "width", "m"),
    "max_length": ("length", "length", "m"),
    "max_weight": ("weight", "weight", "t"),
    "max_axle_load": ("axle_load", "axle load", "t"),
}
_SAME_DISTANCE_M = 1.0  # edges this close to the nearest one count as equally near


def _broken_limit(edge: dict[str, Any], truck: dict[str, float]) -> str | None:
    for rule in edge["access_restrictions"]:
        if rule["type"] in _LIMITS and rule["truck"] and not rule["except_destination"]:
            option, word, unit = _LIMITS[rule["type"]]
            if truck[option] > rule["value"]:
                return f"{word} limit of {rule['value']:g} {unit}"
    return None


def _edge_problem(
    edge: dict[str, Any], truck: dict[str, float], exclusions: Sequence[Exclusion]
) -> tuple[str, str] | None:
    road = LineString(decode_polyline6(edge["edge_info"]["shape"]))
    names = [e.name for e in exclusions if any(s.intersects(road) for s in e.shapes)]
    if names:
        return "ON_BLOCKED_ROAD", f"On a road segment blocked by: {', '.join(names)}."
    limit = _broken_limit(edge, truck)
    return limit and ("ROAD_LIMIT", f"The road here has a {limit}, too low for this truck.")


def road_problems(
    engine: Engine,
    points: list[LonLat],
    vehicle_type: VehicleType,
    exclusions: Sequence[Exclusion] = (),
) -> list[tuple[str, str] | None]:
    """Why this truck cannot stop at each point, or None if it can.

    Valhalla does not fully check the segment where a trip starts or ends: it may
    drive across a blocked one, and its matrix ignores size limits there. So a
    point is refused when every road segment nearest to it is blocked or too small.
    """
    costing = truck_costing(vehicle_type)
    truck = costing["costing_options"]["truck"]
    result: list[tuple[str, str] | None] = []
    for start in range(0, len(points), BLOCK):
        request = {
            "locations": [location(p) for p in points[start : start + BLOCK]],
            "verbose": True,
            **costing,
        }
        try:
            found = engine.call("locate", request)
        except ValhallaError as exc:
            raise RoutingError("ROUTING_FAILED", f"Could not look up roads: {exc}") from exc
        for item in found:
            edges = item.get("edges") or []
            nearest = min((edge["distance"] for edge in edges), default=None)
            if nearest is None or nearest > MAX_SNAP_DISTANCE_M:
                result.append(NO_ROAD)
                continue
            found_here = [
                _edge_problem(edge, truck, exclusions)
                for edge in edges
                if edge["distance"] <= nearest + _SAME_DISTANCE_M
            ]
            result.append(found_here[0] if all(found_here) else None)
    return result


def build_matrix(
    engine: Engine,
    points: list[LonLat],
    vehicle_type: VehicleType,
    exclude: Rings,
    usable: list[bool],
) -> tuple[np.ndarray, np.ndarray]:
    """(seconds, metres) as uint32 arrays. Pairs with no route hold UNREACHABLE.

    Points marked not usable are left out of the requests and stay unreachable.
    """
    size = len(points)
    seconds = np.full((size, size), UNREACHABLE, dtype=np.uint32)
    metres = np.full((size, size), UNREACHABLE, dtype=np.uint32)
    indices = [i for i in range(size) if usable[i]]
    blocks = [indices[i : i + BLOCK] for i in range(0, len(indices), BLOCK)]
    for rows in blocks:
        for cols in blocks:
            request = {
                "sources": [location(points[i]) for i in rows],
                "targets": [location(points[i]) for i in cols],
                "exclude_polygons": exclude,
                "units": "kilometers",
                "verbose": False,
                **truck_costing(vehicle_type),
            }
            try:
                cells = engine.call("matrix", request)["sources_to_targets"]
            except ValhallaError as exc:
                raise RoutingError(
                    "ROUTING_FAILED", f"Could not calculate travel times: {exc}"
                ) from exc
            for r, row in enumerate(rows):
                for c, col in enumerate(cols):
                    time_s, km = cells["durations"][r][c], cells["distances"][r][c]
                    if time_s is not None and km is not None:
                        seconds[row, col] = round(time_s)
                        metres[row, col] = round(km * 1000)
    np.fill_diagonal(seconds, 0)
    np.fill_diagonal(metres, 0)
    return seconds, metres
