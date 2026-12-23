"""Turn restrictions into the polygons Valhalla must avoid.

Valhalla drops every road segment that touches an exclusion polygon. Areas are
used whole. A line must not be buffered, because that would also close the
roads crossing it, so each road segment under it gets one small square instead.
"""
from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

import shapely
from pyproj import Transformer
from shapely.geometry import LineString, Point, Polygon, box, mapping, shape
from shapely.geometry.base import BaseGeometry
from valhalla import ValhallaError

from .engine import Engine, location
from .errors import RoutingError
from .models import LonLat, Restriction

_TO_METRES = Transformer.from_crs(4326, 32644, always_xy=True)
_TO_DEGREES = Transformer.from_crs(32644, 4326, always_xy=True)

CUT_SIZE_M = 10.0
MIN_CUT_SIZE_M = 1.0
CUT_MAX_SHARE_OF_SEGMENT = 0.4  # keeps cuts on short segments clear of the junctions
CUT_CLEARANCE_M = 0.5  # gap kept between a cut and any road that is not being blocked
# Where to try the cut along the segment. The midpoint, unless another road is there.
CUT_POSITIONS = (0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8)

MATCH_POINT_SPACING_M = 25.0
MATCH_SEARCH_RADIUS_M = 50.0
MATCH_GPS_ACCURACY_M = 10.0
MATCH_MAX_POINTS = 15_000  # Valhalla accepts 16,000
# A line drawn slightly past a junction should not block the next segment.
OVERSHOOT_MAX_M = 25.0
OVERSHOOT_MAX_SHARE = 0.25

CIRCLE_QUARTER_SEGMENTS = 16
NEAR_JOB_PADDING_M = 50_000


def to_metres(geom: BaseGeometry) -> BaseGeometry:
    return shapely.transform(geom, _TO_METRES.transform, interleaved=False)


def to_degrees(geom: BaseGeometry) -> BaseGeometry:
    return shapely.transform(geom, _TO_DEGREES.transform, interleaved=False)


def decode_polyline6(encoded: str) -> list[LonLat]:
    points: list[LonLat] = []
    index = lat = lon = 0
    while index < len(encoded):
        deltas = []
        for _ in range(2):
            shift = value = 0
            while True:
                byte = ord(encoded[index]) - 63
                index += 1
                value |= (byte & 0x1F) << shift
                shift += 5
                if byte < 0x20:
                    break
            deltas.append(~(value >> 1) if value & 1 else value >> 1)
        lat += deltas[0]
        lon += deltas[1]
        points.append((lon / 1e6, lat / 1e6))
    return points


# --- areas -----------------------------------------------------------------


def _parse(geometry: dict[str, Any], expected: str) -> BaseGeometry:
    try:
        geom = shape(geometry)
    except Exception as exc:
        raise RoutingError("INVALID_GEOMETRY", "The shape is not valid GeoJSON.") from exc
    if geom.geom_type != expected or geom.is_empty:
        raise RoutingError(
            "INVALID_GEOMETRY", f"Expected a {expected}, got {geom.geom_type}."
        )
    west, south, east, north = geom.bounds
    if not (-180 <= west <= east <= 180 and -90 <= south <= north <= 90):
        raise RoutingError(
            "INVALID_GEOMETRY", "Coordinates must be [longitude, latitude] in degrees."
        )
    return geom


def polygon_area(geometry: dict[str, Any]) -> Polygon:
    polygon = _parse(geometry, "Polygon")
    if not polygon.is_valid:
        raise RoutingError(
            "INVALID_GEOMETRY",
            "The polygon crosses itself. Redraw it so its edges do not cross.",
            reason=shapely.is_valid_reason(polygon),
        )
    if polygon.interiors:
        raise RoutingError(
            "INVALID_GEOMETRY", "Polygons with holes are not supported. Draw separate areas."
        )
    return polygon


def circle_area(geometry: dict[str, Any], radius_m: float | None) -> Polygon:
    centre = _parse(geometry, "Point")
    if not radius_m or radius_m <= 0:
        raise RoutingError("INVALID_GEOMETRY", "A circle needs a radius in metres.")
    # A buffer's corners lie on the circle and its sides cut inside it, so scale
    # up slightly to cover the full radius.
    outer = radius_m / math.cos(math.pi / (4 * CIRCLE_QUARTER_SEGMENTS))
    return to_degrees(to_metres(centre).buffer(outer, quad_segs=CIRCLE_QUARTER_SEGMENTS))


# --- lines -----------------------------------------------------------------


@dataclass
class LineMatch:
    segments: list[LineString] = field(default_factory=list)  # degrees
    cuts: list[Polygon] = field(default_factory=list)  # degrees
    warnings: list[str] = field(default_factory=list)

    def to_geojson(self) -> dict[str, Any]:
        return {
            "segments": [mapping(s) for s in self.segments],
            "cuts": [mapping(c) for c in self.cuts],
            "warnings": self.warnings,
        }


# Restrictions are often drawn on roads trucks may not use, so match as a car
# that ignores access rules.
_ANY_ROAD = {
    "costing": "auto",
    "costing_options": {
        "auto": {"ignore_access": True, "ignore_oneways": True, "ignore_restrictions": True}
    },
}


def _square(centre: Point, size: float) -> Polygon:
    half = size / 2
    return box(centre.x - half, centre.y - half, centre.x + half, centre.y + half)


def _matched_edges(engine: Engine, line_m: LineString) -> list[tuple[int, LineString]]:
    """(edge id, covered part in metres) for each segment the drawn line follows."""
    dense = shapely.segmentize(line_m, MATCH_POINT_SPACING_M)
    if len(dense.coords) > MATCH_MAX_POINTS:
        raise RoutingError("LINE_TOO_LONG", "The line is too long. Split it into shorter lines.")
    try:
        trace = engine.call(
            "trace_attributes",
            {
                "shape": [location(p) for p in to_degrees(dense).coords],
                "shape_match": "map_snap",
                "trace_options": {
                    "search_radius": MATCH_SEARCH_RADIUS_M,
                    "gps_accuracy": MATCH_GPS_ACCURACY_M,
                },
                **_ANY_ROAD,
            },
        )
    except ValhallaError as exc:
        raise RoutingError(
            "LINE_NOT_ON_ROAD",
            "The line does not follow a road. "
            f"Draw it within {MATCH_SEARCH_RADIUS_M:.0f} m of one.",
        ) from exc

    points = decode_polyline6(trace["shape"])
    corridor = line_m.buffer(MATCH_SEARCH_RADIUS_M)
    last = len(trace["edges"]) - 1
    found = []
    for i, edge in enumerate(trace["edges"]):
        part = points[edge["begin_shape_index"] : edge["end_shape_index"] + 1]
        if len(part) < 2:
            continue
        covered = to_metres(LineString(part))
        share = edge.get("target_percent_along", 1.0) - edge.get("source_percent_along", 0.0)
        if 0 < i < last or last == 0:
            overshoot = False
        else:
            overshoot = covered.length < OVERSHOOT_MAX_M and share < OVERSHOOT_MAX_SHARE
        # The matcher may bridge a gap with a detour that was never drawn.
        if not overshoot and corridor.contains(covered.interpolate(0.5, normalized=True)):
            found.append((edge["id"], covered))
    return found


def _roads_near(engine: Engine, point_m: Point) -> dict[str, tuple[set[int], LineString]]:
    """Segments near a point: encoded shape -> (edge ids, line in metres).

    Both directions of a road share one shape, so they come back as one entry.
    """
    point = to_degrees(point_m)
    result = engine.call(
        "locate",
        {
            "locations": [
                location((point.x, point.y), radius=CUT_SIZE_M * 2, minimum_reachability=0)
            ],
            "verbose": True,
            **_ANY_ROAD,
        },
    )
    roads: dict[str, tuple[set[int], LineString]] = {}
    for edge in result[0].get("edges") or []:
        encoded = edge["edge_info"]["shape"]
        if encoded not in roads:
            roads[encoded] = (set(), to_metres(LineString(decode_polyline6(encoded))))
        roads[encoded][0].add(edge["edge_id"]["value"])
    return roads


def _place_cut(
    engine: Engine, segment: LineString, own: str, blocked: set[str]
) -> tuple[Polygon, bool]:
    """A square on the segment that touches no other open road, if there is one."""
    size = max(MIN_CUT_SIZE_M, min(CUT_SIZE_M, segment.length * CUT_MAX_SHARE_OF_SEGMENT))
    sizes = [size]
    while sizes[-1] > MIN_CUT_SIZE_M:
        sizes.append(max(MIN_CUT_SIZE_M, sizes[-1] / 2))
    candidates = []
    for position in CUT_POSITIONS:
        centre = segment.interpolate(position, normalized=True)
        others = [
            line
            for encoded, (_, line) in _roads_near(engine, centre).items()
            if encoded != own and encoded not in blocked
        ]
        candidates.append((centre, others))
        cut = _square(centre, size)
        if not any(cut.distance(line) < CUT_CLEARANCE_M for line in others):
            return cut, True
    for smaller in sizes[1:]:
        for centre, others in candidates:
            cut = _square(centre, smaller)
            if not any(cut.distance(line) < CUT_CLEARANCE_M for line in others):
                return cut, True
    return _square(candidates[0][0], sizes[-1]), False


def match_line(engine: Engine, geometry: dict[str, Any]) -> LineMatch:
    """Match a drawn line to roads and make one cut per matched segment."""
    line = _parse(geometry, "LineString")
    line_m = to_metres(line)
    if line_m.length < 1:
        raise RoutingError("INVALID_GEOMETRY", "The line is too short.")

    segments: dict[str, LineString] = {}
    for edge_id, covered in _matched_edges(engine, line_m):
        nearby = _roads_near(engine, covered.interpolate(0.5, normalized=True))
        own = next((shape_ for shape_, (ids, _) in nearby.items() if edge_id in ids), None)
        if own is None:  # not listed; the covered part still lies on the segment
            segments.setdefault(f"edge:{edge_id}", covered)
        else:
            segments.setdefault(own, nearby[own][1])
    if not segments:
        raise RoutingError("LINE_NOT_ON_ROAD", "The line does not cover any road segment.")

    match = LineMatch()
    blocked = set(segments)
    unclear = 0
    for own, segment in segments.items():
        cut, clear = _place_cut(engine, segment, own, blocked)
        unclear += not clear
        match.segments.append(to_degrees(segment))
        match.cuts.append(to_degrees(cut))
    if unclear:
        match.warnings.append(
            f"{unclear} cut(s) also touch another road running very close by. "
            "Check the preview before saving."
        )
    return match


# --- choosing exclusions for a job ------------------------------------------


@dataclass(frozen=True)
class Exclusion:
    restriction_id: str
    name: str
    is_line: bool
    shapes: tuple[Polygon, ...]  # degrees


def build_exclusion(restriction: Restriction) -> Exclusion:
    if restriction.shape == "polygon":
        shapes = (polygon_area(restriction.geometry),)
    elif restriction.shape == "circle":
        shapes = (circle_area(restriction.geometry, restriction.radius_m),)
    else:
        if not restriction.cuts:
            # Without cuts a line blocks nothing; never let that pass silently.
            raise RoutingError(
                "RESTRICTION_NOT_READY",
                f'Restriction "{restriction.name}" has no road cuts yet. '
                "Open it and save it again.",
                restriction_id=restriction.id,
            )
        shapes = tuple(polygon_area(cut) for cut in restriction.cuts)
    return Exclusion(restriction.id, restriction.name, restriction.shape == "line", shapes)


def applies(
    restriction: Restriction, vehicle_type_id: str, horizon: tuple[datetime, datetime]
) -> bool:
    """Active, for this vehicle type, and valid at any time during the job."""
    start, end = horizon
    return (
        restriction.active
        and (restriction.blocks_all_types or vehicle_type_id in restriction.vehicle_type_ids)
        and (restriction.valid_from is None or restriction.valid_from <= end)
        and (restriction.valid_to is None or restriction.valid_to >= start)
    )


def near_job(exclusions: Iterable[Exclusion], points: Iterable[LonLat]) -> list[Exclusion]:
    area = to_metres(shapely.MultiPoint(list(points))).buffer(NEAR_JOB_PADDING_M).envelope
    return [e for e in exclusions if any(to_metres(s).intersects(area) for s in e.shapes)]


def to_exclude_polygons(exclusions: Iterable[Exclusion]) -> list[list[list[float]]]:
    """Rings for Valhalla's exclude_polygons."""
    return [[list(p) for p in s.exterior.coords] for e in exclusions for s in e.shapes]
