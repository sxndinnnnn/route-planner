from __future__ import annotations

from datetime import datetime, timedelta, timezone

from shapely.geometry import mapping

from app.routing.exclusions import match_line
from app.routing.models import Job, Restriction, Stop, Vehicle, VehicleType
from synthetic import at

DAY = datetime(2027, 1, 5, 8, tzinfo=timezone(timedelta(hours=5, minutes=30)))
SHIFT = (DAY, DAY + timedelta(hours=10))

SMALL = VehicleType(id="small", name="Small", height_m=2.5, width_m=2, length_m=6, weight_t=5)
TALL = VehicleType(id="tall", name="Tall", height_m=4, width_m=2.5, length_m=10, weight_t=15)
TYPES = [SMALL, TALL]


def job(stops, *, vehicles=1, type_id="small", capacity=100, start=(1, 1.5), end=None, **stop_args):
    return Job(
        vehicles=[
            Vehicle(ref=f"V{i + 1}", vehicle_type_id=type_id, capacity=capacity,
                    start=at(*start), end=at(*(end or start)), shift=SHIFT)
            for i in range(vehicles)
        ],
        stops=[
            Stop(ref=f"S{i + 1}", location=at(*p), demand=10, service_s=60, **stop_args)
            for i, p in enumerate(stops)
        ],
    )


def line(engine, *points, id="line", **extra) -> Restriction:
    geometry = {"type": "LineString", "coordinates": [at(*p) for p in points]}
    cuts = [mapping(c) for c in match_line(engine, geometry).cuts]
    return Restriction(id=id, name="Blocked road", shape="line", geometry=geometry, cuts=cuts,
                       **extra)


def rectangle(a, b, id="area", **extra) -> Restriction:
    ring = [at(a[0], a[1]), at(b[0], a[1]), at(b[0], b[1]), at(a[0], b[1]), at(a[0], a[1])]
    return Restriction(id=id, name="Blocked area", shape="polygon",
                       geometry={"type": "Polygon", "coordinates": [ring]}, **extra)
