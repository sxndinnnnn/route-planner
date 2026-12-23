"""Restrictions: areas and lines that some or all truck types must avoid."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Response
from fastapi.exceptions import RequestValidationError
from pydantic import AwareDatetime, Field, ValidationError, model_validator

from ..auth import AdminUser, CurrentUser, User
from ..errors import ApiError
from ..routing.engine import get_engine
from ..routing.exclusions import circle_area, match_line, polygon_area
from ..routing.models import Strict
from .fields import Name, Reason

router = APIRouter(prefix="/api/restrictions")

MAX_RADIUS_M = 50_000
COLUMNS = "*,restriction_vehicle_types(vehicle_type_id),restriction_cuts(geom)"


class RestrictionInput(Strict):
    name: Name
    reason: Reason = ""
    shape: Literal["circle", "polygon", "line"]
    geometry: dict[str, Any]  # GeoJSON Point, Polygon or LineString
    radius_m: float | None = Field(default=None, gt=0, le=MAX_RADIUS_M)
    blocks_all_types: bool = True
    vehicle_type_ids: list[UUID] = []
    active: bool = True
    valid_from: AwareDatetime | None = None
    valid_to: AwareDatetime | None = None

    @model_validator(mode="after")
    def consistent(self) -> RestrictionInput:
        if (self.shape == "circle") != (self.radius_m is not None):
            raise ValueError("a circle needs a radius, and other shapes must not have one")
        if self.valid_from and self.valid_to and self.valid_from >= self.valid_to:
            raise ValueError("the end date must be after the start date")
        if self.blocks_all_types and self.vehicle_type_ids:
            raise ValueError("choose either all truck types or a list, not both")
        if not self.blocks_all_types and not self.vehicle_type_ids:
            raise ValueError("choose at least one truck type, or block all of them")
        if len(set(self.vehicle_type_ids)) != len(self.vehicle_type_ids):
            raise ValueError("a truck type is listed twice")
        return self


class Line(Strict):
    geometry: dict[str, Any]


def _same_time(a: str | None, b: str | None) -> bool:
    return bool(a and b) and datetime.fromisoformat(a) == datetime.fromisoformat(b)


def _tiles_date() -> str:
    """Lines need to know which road data they were matched to."""
    date = get_engine().tiles_date
    if not date:
        raise ApiError(503, "ROAD_DATA_UNDATED", "The road data has no date. Ask an administrator "
                       "to load it again.")
    return date


def _from_row(row: dict[str, Any]) -> dict[str, Any]:
    links = row.pop("restriction_vehicle_types")
    row["geometry"] = row.pop("geom")
    row["vehicle_type_ids"] = [link["vehicle_type_id"] for link in links]
    row["cuts"] = [cut["geom"] for cut in row.pop("restriction_cuts")]
    cuts_date = row.pop("cuts_tiles_date")
    row["cuts_outdated"] = row["shape"] == "line" and not (
        row["cuts"] and _same_time(cuts_date, get_engine().tiles_date)
    )
    return row


def _get(user: User, restriction_id: UUID | str) -> dict[str, Any]:
    rows = user.db.request(
        "GET", "restrictions", {"id": f"eq.{restriction_id}", "select": COLUMNS}
    )
    if not rows:
        raise ApiError(404, "NOT_FOUND", "This restriction no longer exists.")
    return rows[0]


def _save(
    user: User, new: RestrictionInput, cuts: list[dict[str, Any]], cuts_date: str | None,
    restriction_id: UUID | None = None,
) -> dict[str, Any]:
    body = new.model_dump(mode="json", exclude={"geometry", "vehicle_type_ids"})
    saved = user.db.call("save_restriction", {
        "restriction": {**body, "geom": new.geometry, "cuts_tiles_date": cuts_date},
        "vehicle_type_ids": [str(i) for i in new.vehicle_type_ids],
        "cuts": cuts,
        "restriction_id": str(restriction_id) if restriction_id else None,
    })
    if saved is None:
        raise ApiError(404, "NOT_FOUND", "This restriction no longer exists.")
    return _from_row(_get(user, saved))


def _make_cuts(new: RestrictionInput) -> tuple[list[dict[str, Any]], str | None]:
    """Check the shape. For a line, also work out its cuts."""
    if new.shape == "circle":
        circle_area(new.geometry, new.radius_m)
    elif new.shape == "polygon":
        polygon_area(new.geometry)
    else:
        return match_line(get_engine(), new.geometry).to_geojson()["cuts"], _tiles_date()
    return [], None


def all_restrictions(user: User) -> list[dict[str, Any]]:
    rows = user.db.select_all("restrictions", {"select": COLUMNS, "order": "created_at.desc,id"})
    return [_from_row(row) for row in rows]


@router.get("")
def list_restrictions(user: CurrentUser) -> list[dict[str, Any]]:
    return all_restrictions(user)


@router.post("", status_code=201)
def create_restriction(new: RestrictionInput, user: AdminUser) -> dict[str, Any]:
    return _save(user, new, *_make_cuts(new))


@router.post("/preview")
def preview_line(line: Line, user: AdminUser) -> dict[str, Any]:
    return match_line(get_engine(), line.geometry).to_geojson()


@router.patch("/{restriction_id}")
def change_restriction(
    restriction_id: UUID, change: dict[str, Any], user: AdminUser
) -> dict[str, Any]:
    """Send only what changes. The result is checked as a whole, like a new restriction."""
    row = _get(user, restriction_id)
    cuts_date = row["cuts_tiles_date"]
    old = _from_row(row)
    fields = {name: old[name] for name in RestrictionInput.model_fields}
    if change.get("blocks_all_types") is True:
        fields["vehicle_type_ids"] = []
    try:
        new = RestrictionInput.model_validate({**fields, **change})
    except ValidationError as exc:
        raise RequestValidationError(
            [{**e, "loc": ("body", *e["loc"])} for e in exc.errors()]
        ) from exc
    # Sending a geometry always matches the line again, even if it is the same one.
    # Otherwise the cuts stay, so switching a restriction off never depends on road data.
    if "geometry" in change or new.shape != old["shape"]:
        return _save(user, new, *_make_cuts(new), restriction_id)
    return _save(user, new, old["cuts"], cuts_date, restriction_id)


@router.delete("/{restriction_id}", status_code=204)
def delete_restriction(restriction_id: UUID, user: AdminUser) -> Response:
    if not user.db.request("DELETE", "restrictions", {"id": f"eq.{restriction_id}"}):
        raise ApiError(404, "NOT_FOUND", "This restriction no longer exists.")
    return Response(status_code=204)
