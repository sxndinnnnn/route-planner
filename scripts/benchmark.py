"""Measure a job against local tiles:  python scripts/benchmark.py --tiles data/tiles.tar"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "api"))

started = time.perf_counter()
from app.routers.benchmark import measure, sample_job, sample_restrictions  # noqa: E402
from app.routing.engine import Engine  # noqa: E402

import_s = time.perf_counter() - started

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--tiles", type=Path, default=Path("data/tiles.tar"))
parser.add_argument("--stops", type=int, default=100)
parser.add_argument("--restrictions", type=int, default=20)
parser.add_argument("--depot", type=float, nargs=2, default=(79.90, 6.95), metavar=("LON", "LAT"))
parser.add_argument("--spread", type=float, default=0.12, help="degrees")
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
