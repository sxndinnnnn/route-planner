"""Truck types. They are switched off rather than deleted, so old jobs keep their meaning."""
from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter
from pydantic import Field

from ..auth import AdminUser, CurrentUser
from ..errors import ApiError
from ..routing.models import Strict
from .fields import Name

router = APIRouter(prefix="/api/vehicle-types")


class VehicleTypeInput(Strict):
    name: Name
    height_m: Annotated[float, Field(gt=0, le=10)]
    width_m: Annotated[float, Field(gt=0, le=10)]
    length_m: Annotated[float, Field(gt=0, le=50)]
    weight_t: Annotated[float, Field(gt=0, le=100)]
    active: bool = True


class VehicleTypeChange(Strict):
    # The defaults are never used: only fields that were sent are saved.
    name: Name = ""
    height_m: Annotated[float, Field(gt=0, le=10)] = 1
    width_m: Annotated[float, Field(gt=0, le=10)] = 1
    length_m: Annotated[float, Field(gt=0, le=50)] = 1
    weight_t: Annotated[float, Field(gt=0, le=100)] = 1
    active: bool = True


@router.get("")
def list_vehicle_types(user: CurrentUser) -> list[dict[str, Any]]:
    return user.db.select_all("vehicle_types", {"order": "name,id"})


@router.post("", status_code=201)
def create_vehicle_type(new: VehicleTypeInput, user: AdminUser) -> dict[str, Any]:
    return user.db.request("POST", "vehicle_types", body=new.model_dump())[0]


@router.patch("/{vehicle_type_id}")
def change_vehicle_type(
    vehicle_type_id: UUID, change: VehicleTypeChange, user: AdminUser
) -> dict[str, Any]:
    body = change.model_dump(exclude_unset=True)
    if not body:
        raise ApiError(422, "INVALID_INPUT", "Nothing to change.")
    rows = user.db.request("PATCH", "vehicle_types", {"id": f"eq.{vehicle_type_id}"}, body)
    if not rows:
        raise ApiError(404, "NOT_FOUND", "This truck type no longer exists.")
    return rows[0]
