"""Measure a job against local tiles:  python scripts/benchmark.py --tiles data/tiles.tar"""
from __future__ import annotations

import argparse
import json
import random
import resource
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "api"))

started = time.perf_counter()
from app.routing.engine import Engine  # noqa: E402
from app.routing.job import JobResult, run_job  # noqa: E402
from app.routing.models import Job, Restriction, Stop, Vehicle, VehicleType  # noqa: E402

import_s = time.perf_counter() - started

# Made-up test data around greater Colombo.
DEPOT = (79.90, 6.95)
SPREAD_DEG = 0.12
TRUCK = VehicleType(id="t1", name="Test truck", height_m=3.8, width_m=2.5, length_m=9, weight_t=15)


def sample_job(
    stops: int, depot: tuple[float, float] = DEPOT, spread: float = SPREAD_DEG, seed: int = 1
) -> Job:
    rng = random.Random(seed)
    day = datetime(2027, 1, 5, 8, tzinfo=timezone(timedelta(hours=5, minutes=30)))
    vehicles = max(1, -(-stops // 12))
    return Job(
        vehicles=[
            Vehicle(ref=f"V{i + 1}", vehicle_type_id=TRUCK.id, capacity=150, start=depot,
                    end=depot, shift=(day, day + timedelta(hours=10)))
            for i in range(vehicles)
        ],
        stops=[
            Stop(ref=f"S{i + 1}",
                 # Keep to the east of the depot; the sea is to the west.
                 location=(depot[0] + rng.random() * spread,
                           depot[1] + (rng.random() - 0.5) * spread),
                 demand=10, service_s=600)
            for i in range(stops)
        ],
    )


def sample_restrictions(
    count: int, depot: tuple[float, float] = DEPOT, spread: float = SPREAD_DEG, seed: int = 2
) -> list[Restriction]:
    rng = random.Random(seed)
    return [
        Restriction(
            id=f"r{i}", name=f"Test area {i + 1}", shape="circle", radius_m=150,
            geometry={"type": "Point", "coordinates": [
                depot[0] + (0.1 + 0.9 * rng.random()) * spread,
                depot[1] + (rng.random() - 0.5) * spread]},
        )
        for i in range(count)
    ]


def measure(engine: Engine, job: Job, restrictions: list[Restriction]) -> tuple[JobResult, dict]:
    started = time.perf_counter()
    result = run_job(engine, job, [TRUCK], restrictions)
    return result, {
        "total_s": round(time.perf_counter() - started, 2),
        "timings_s": result.timings_s,
        "peak_memory_mb": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024),
        "clean": result.clean,
        "restricted": {"routes": len(result.restricted.routes),
                       "unassigned": len(result.restricted.unassigned),
                       "km": result.restricted.distance_m / 1000,
                       "violations": result.restricted.violation_count},
        "baseline": {"routes": len(result.baseline.routes),
                     "unassigned": len(result.baseline.unassigned),
                     "km": result.baseline.distance_m / 1000,
                     "violations": result.baseline.violation_count},
    }


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--tiles", type=Path, default=Path("data/tiles.tar"))
parser.add_argument("--stops", type=int, default=100)
parser.add_argument("--restrictions", type=int, default=20)
parser.add_argument("--depot", type=float, nargs=2, default=DEPOT, metavar=("LON", "LAT"))
parser.add_argument("--spread", type=float, default=SPREAD_DEG, help="degrees")
args = parser.parse_args()

started = time.perf_counter()
engine = Engine(args.tiles)
load_s = time.perf_counter() - started
depot = tuple(args.depot)
_, report = measure(
    engine, sample_job(args.stops, depot, args.spread),
    sample_restrictions(args.restrictions, depot, args.spread),
)
print(json.dumps({"import_s": round(import_s, 2), "engine_load_s": round(load_s, 3), **report},
                 indent=2))
