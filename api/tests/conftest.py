from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "api"), str(ROOT / "scripts"), str(ROOT / "api" / "tests")]

import build_tiles  # noqa: E402
import synthetic  # noqa: E402
from app.routing.engine import Engine  # noqa: E402
from local_supabase import people, supabase  # noqa: E402, F401


@pytest.fixture(scope="session")
def tile_path(tmp_path_factory) -> Path:
    folder = tmp_path_factory.mktemp("tiles")
    pbf = folder / "grid.osm.pbf"
    synthetic.write_pbf(pbf)
    build_tiles.build(pbf, folder / "out", "synthetic")
    return folder / "out" / "tiles.tar"


@pytest.fixture(scope="session")
def engine(tile_path) -> Engine:
    return Engine(tile_path)
