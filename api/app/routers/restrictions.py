"""Restrictions. Phase 2 covers areas for all truck types; phase 3 adds lines and the rest."""
from __future__ import annotations

from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Response
from pydantic import AwareDatetime, Field, StringConstraints, model_validator

from ..auth import AdminUser, CurrentUser
from ..errors import ApiError
from ..routing.exclusions import circle_area, polygon_area
from ..routing.models import Strict

router = APIRouter(prefix="/api/restrictions")

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
MAX_RADIUS_M = 50_000


class Dates(Strict):
    valid_from: AwareDatetime | None = None
    valid_to: AwareDatetime | None = None

    @model_validator(mode="after")
    def in_order(self) -> Dates:
        if self.valid_from and self.valid_to and self.valid_from >= self.valid_to:
            raise ValueError("the end date must be after the start date")
        return self


class NewRestriction(Dates):
    name: Name
    reason: Reason = ""
    # A line blocks nothing until its cuts exist, so lines wait for phase 3.
    shape: Literal["circle", "polygon"]
    geometry: dict[str, Any]
    radius_m: float | None = Field(default=None, gt=0, le=MAX_RADIUS_M)
    active: bool = True

    @model_validator(mode="after")
    def radius_fits_shape(self) -> NewRestriction:
        if (self.shape == "circle") != (self.radius_m is not None):
            raise ValueError("a circle needs radius_m, and other shapes must not have one")
        return self


class RestrictionChange(Dates):
    name: Name = ""
    reason: Reason = ""
    active: bool = True


def _row(row: dict[str, Any]) -> dict[str, Any]:
    row["geometry"] = row.pop("geom")
    return row


def _found(rows: list[dict[str, Any]]) -> dict[str, Any]:
    if not rows:
        raise ApiError(404, "NOT_FOUND", "This restriction no longer exists.")
    return rows[0]


@router.get("")
def list_restrictions(user: CurrentUser) -> list[dict[str, Any]]:
    rows = user.db.request("GET", "restrictions", {"order": "created_at.desc,id"})
    return [_row(row) for row in rows]


@router.post("", status_code=201)
def create_restriction(new: NewRestriction, user: AdminUser) -> dict[str, Any]:
    if new.shape == "circle":
        circle_area(new.geometry, new.radius_m)
    else:
        polygon_area(new.geometry)
    body = new.model_dump(mode="json", exclude={"geometry"})
    return _row(user.db.request("POST", "restrictions", body={**body, "geom": new.geometry})[0])


@router.patch("/{restriction_id}")
def change_restriction(
    restriction_id: UUID, change: RestrictionChange, user: AdminUser
) -> dict[str, Any]:
    body = change.model_dump(mode="json", exclude_unset=True)
    if not body:
        raise ApiError(422, "INVALID_INPUT", "Nothing to change.")
    rows = user.db.request("PATCH", "restrictions", {"id": f"eq.{restriction_id}"}, body)
    return _row(_found(rows))


@router.delete("/{restriction_id}", status_code=204)
def delete_restriction(restriction_id: UUID, user: AdminUser) -> Response:
    _found(user.db.request("DELETE", "restrictions", {"id": f"eq.{restriction_id}"}))
    return Response(status_code=204)
