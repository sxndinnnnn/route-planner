"""Input types shared by the routing modules."""
from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

Lon = Annotated[float, Field(ge=-180, le=180)]
Lat = Annotated[float, Field(ge=-90, le=90)]
LonLat = tuple[Lon, Lat]
Window = tuple[AwareDatetime, AwareDatetime]
MAX_LOAD = 2**31 - 1  # the database column is a 32-bit integer


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class VehicleType(Strict):
    id: str
    name: str
    height_m: float = Field(gt=0)
    width_m: float = Field(gt=0)
    length_m: float = Field(gt=0)
    weight_t: float = Field(gt=0)


class Vehicle(Strict):
    ref: str = Field(min_length=1)
    vehicle_type_id: str
    capacity: int = Field(ge=0, le=MAX_LOAD)
    start: LonLat
    end: LonLat
    shift: Window


class Stop(Strict):
    ref: str = Field(min_length=1)
    location: LonLat
    demand: int = Field(default=0, ge=0, le=MAX_LOAD)
    service_s: int = Field(default=0, ge=0, le=7 * 24 * 3600)
    window: Window | None = None


class Job(Strict):
    vehicles: list[Vehicle] = Field(min_length=1)
    stops: list[Stop] = Field(min_length=1)

    @model_validator(mode="after")
    def check(self) -> Job:
        for label, items in (("vehicle", self.vehicles), ("stop", self.stops)):
            refs = [item.ref for item in items]
            repeated = sorted({ref for ref in refs if refs.count(ref) > 1})
            if repeated:
                raise ValueError(f"duplicate {label} ref: {', '.join(repeated)}")
        for vehicle in self.vehicles:
            if vehicle.shift[0] >= vehicle.shift[1]:
                raise ValueError(f"vehicle {vehicle.ref}: shift must end after it starts")
        for stop in self.stops:
            if stop.window and stop.window[0] > stop.window[1]:
                raise ValueError(f"stop {stop.ref}: window must end after it starts")
        return self

    @property
    def horizon(self) -> tuple[datetime, datetime]:
        return min(v.shift[0] for v in self.vehicles), max(v.shift[1] for v in self.vehicles)

    @property
    def points(self) -> list[LonLat]:
        depots = [p for v in self.vehicles for p in (v.start, v.end)]
        return depots + [s.location for s in self.stops]


class Restriction(Strict):
    id: str
    name: str
    shape: Literal["circle", "polygon", "line"]
    geometry: dict[str, Any]  # GeoJSON: Point, Polygon or LineString
    radius_m: float | None = Field(default=None, gt=0)
    blocks_all_types: bool = True
    vehicle_type_ids: list[str] = []
    active: bool = True
    valid_from: AwareDatetime | None = None
    valid_to: AwareDatetime | None = None
    cuts: list[dict[str, Any]] = []  # GeoJSON polygons, for lines only
