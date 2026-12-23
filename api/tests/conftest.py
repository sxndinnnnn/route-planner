from __future__ import annotations

import sys
import uuid
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "api"), str(ROOT / "scripts"), str(ROOT / "api" / "tests")]

import build_tiles  # noqa: E402
import synthetic  # noqa: E402
from app.routing.engine import Engine, get_engine  # noqa: E402
from local_supabase import TRUCK, people, supabase  # noqa: E402, F401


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


@pytest.fixture
def roads(tile_path, monkeypatch):
    """The API uses the made-up road network."""
    monkeypatch.setenv("VALHALLA_TILE_PATH", str(tile_path))
    get_engine.cache_clear()
    yield
    get_engine.cache_clear()


@pytest.fixture
def admin(people):  # noqa: F811
    yield people["admin"]
    for row in people["admin"].api("GET", "/api/restrictions").json():
        people["admin"].api("DELETE", f"/api/restrictions/{row['id']}")


@pytest.fixture
def truck(admin):
    return admin.api("POST", "/api/vehicle-types", json={**TRUCK, "name": uuid.uuid4().hex}).json()
