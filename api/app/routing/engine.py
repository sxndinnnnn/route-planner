"""Valhalla, running inside this process. One Actor per process, reused."""
from __future__ import annotations

import json
import os
import threading
from functools import lru_cache
from pathlib import Path
from typing import Any

import valhalla

from .errors import RoutingError
from .models import LonLat, VehicleType

DEFAULT_TILE_PATH = Path(__file__).resolve().parents[2] / "data" / "tiles.tar"

# Valhalla request limits. Its defaults (10 km total ring length, 100 vertices,
# 20 truck stops per route) are far too small for this app.
MAX_EXCLUDE_POLYGONS_LENGTH_M = 5_000_000
MAX_EXCLUDE_POLYGONS_VERTICES = 20_000
MAX_ROUTE_LOCATIONS = 500
MAX_MATRIX_DISTANCE_M = 1_000_000  # Sri Lanka is about 430 km long
MAX_MATRIX_PAIRS_PER_REQUEST = 2_500  # matrix.py splits larger jobs into blocks

# A stop further than this from any road the truck may use is refused. Without
# this check Valhalla would quietly use a road up to 35 km away.
MAX_SNAP_DISTANCE_M = 500
DEFAULT_AXLE_LOAD_T = 9.07  # Valhalla's own default


def truck_costing(vehicle_type: VehicleType) -> dict[str, Any]:
    return {
        "costing": "truck",
        "costing_options": {
            "truck": {
                "height": vehicle_type.height_m,
                "width": vehicle_type.width_m,
                "length": vehicle_type.length_m,
                "weight": vehicle_type.weight_t,
                # An axle cannot carry more than the whole truck weighs.
                "axle_load": min(DEFAULT_AXLE_LOAD_T, vehicle_type.weight_t),
            }
        },
    }


def location(point: LonLat, **extra: Any) -> dict[str, Any]:
    return {"lon": point[0], "lat": point[1], **extra}


class Engine:
    def __init__(self, tile_path: Path) -> None:
        if not tile_path.is_file():
            raise RoutingError(
                "ROAD_DATA_MISSING",
                "Road data is not installed on the server. Ask an administrator to load it.",
            )
        config = valhalla.get_config(tile_extract=tile_path, tile_dir="")
        limits = config["service_limits"]
        limits["max_exclude_polygons_length"] = MAX_EXCLUDE_POLYGONS_LENGTH_M
        limits["max_exclude_polygons_vertices"] = MAX_EXCLUDE_POLYGONS_VERTICES
        limits["truck"]["max_locations"] = MAX_ROUTE_LOCATIONS
        limits["truck"]["max_matrix_distance"] = MAX_MATRIX_DISTANCE_M
        limits["truck"]["max_matrix_location_pairs"] = MAX_MATRIX_PAIRS_PER_REQUEST
        self._actor = valhalla.Actor(config)
        self._lock = threading.Lock()  # an Actor is not safe to share between threads
        meta = tile_path.with_name("tiles.json")
        self.tiles: dict[str, Any] = json.loads(meta.read_text()) if meta.is_file() else {}

    @property
    def tiles_date(self) -> str | None:
        return self.tiles.get("osm_data_date")

    def call(self, action: str, request: dict[str, Any]) -> Any:
        """Run one Valhalla action. ValhallaError is left for the caller to explain."""
        with self._lock:
            return getattr(self._actor, action)(request)


@lru_cache(maxsize=1)
def get_engine() -> Engine:
    return Engine(Path(os.environ.get("VALHALLA_TILE_PATH") or DEFAULT_TILE_PATH))
