"""Independent check that a finished route touches no exclusion shape."""
from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from shapely.geometry import LineString

from .exclusions import Exclusion, to_degrees, to_metres

# Route shapes are rounded to about 0.1 m, so a road ending exactly on an area's
# edge may appear to poke in. Ignore less than this.
TOLERANCE_M = 0.25


def find_violations(route: LineString, exclusions: Iterable[Exclusion]) -> list[dict[str, Any]]:
    line = to_metres(route)
    violations = []
    for exclusion in exclusions:
        for shape in exclusion.shapes:
            area = to_metres(shape)
            shrunk = area.buffer(-TOLERANCE_M)
            hit = line.intersection(area if shrunk.is_empty else shrunk)
            if hit.is_empty:
                continue
            where = to_degrees(hit.representative_point())
            violations.append(
                {
                    "restriction_id": exclusion.restriction_id,
                    "restriction_name": exclusion.name,
                    "location": [round(where.x, 6), round(where.y, 6)],
                    "length_m": round(hit.length, 1),
                }
            )
    return violations
