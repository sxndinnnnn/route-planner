"""Phase 1 measurements. Only mounted when ENABLE_BENCHMARK=1; remove in phase 2."""
from __future__ import annotations

import os
import random
import resource
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Query

from ..routing.engine import Engine, get_engine
from ..routing.job import JobResult, run_job
from ..routing.models import Job, Restriction, Stop, Vehicle, VehicleType

router = APIRouter()


def process_age_s() -> float:
    """Seconds since the operating system started this process (Linux only)."""
    ticks = int(Path("/proc/self/stat").read_text().rsplit(")", 1)[1].split()[19])
    uptime = float(Path("/proc/uptime").read_text().split()[0])
    return round(uptime - ticks / os.sysconf("SC_CLK_TCK"), 2)


# Cold start as seen from inside: starting Python and importing every library.
IMPORTED_AFTER_S = process_age_s()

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


@router.get("/api/benchmark")
def benchmark(
    stops: Annotated[int, Query(ge=1, le=200)] = 100,
    restrictions: Annotated[int, Query(ge=0, le=200)] = 20,
) -> dict:
    request_at_s = process_age_s()
    started = time.perf_counter()
    engine = get_engine()
    load_s = round(time.perf_counter() - started, 3)
    _, report = measure(engine, sample_job(stops), sample_restrictions(restrictions))
    return {
        "imported_after_s": IMPORTED_AFTER_S,
        "process_age_at_request_s": request_at_s,
        "engine_load_s": load_s,
        "tiles": engine.tiles,
        **report,
    }
