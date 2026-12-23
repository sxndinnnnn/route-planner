"""FastAPI entry point. Every route needs a signed-in user except /api/health."""
from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from . import logs
from .auth import CurrentUser
from .errors import ApiError
from .routers import jobs, restrictions, vehicle_types
from .routing.engine import get_engine
from .routing.errors import RoutingError

app = FastAPI(title="Truck-safe routing", docs_url=None, redoc_url=None, openapi_url=None)
logs.set_up()
app.middleware("http")(logs.log_request)


@app.exception_handler(RoutingError)
def routing_error(request: Request, exc: RoutingError) -> JSONResponse:
    logs.note(request, code=exc.code)
    status = 503 if exc.code == "ROAD_DATA_MISSING" else 422
    return JSONResponse(
        {"code": exc.code, "message": exc.message, "details": exc.details}, status_code=status
    )


@app.exception_handler(ApiError)
def api_error(request: Request, exc: ApiError) -> JSONResponse:
    logs.note(request, code=exc.code)
    wait = exc.details.get("retry_after_s")
    return JSONResponse(
        {"code": exc.code, "message": exc.message, "details": exc.details},
        status_code=exc.status, headers={"Retry-After": str(wait)} if wait else None,
    )


@app.exception_handler(RequestValidationError)
def validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
    logs.note(request, code="INVALID_INPUT")
    problems = [
        {"field": ".".join(str(p) for p in e["loc"][1:]),
         "problem": e["msg"].removeprefix("Value error, ")}
        for e in exc.errors()
    ]
    return JSONResponse(
        {"code": "INVALID_INPUT", "message": "Some values are not valid.",
         "details": {"problems": problems}},
        status_code=422,
    )


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "engine_loaded": True, "tiles_date": get_engine().tiles_date}


@app.get("/api/me")
def me(user: CurrentUser) -> dict:
    return {"id": user.id, "email": user.email, "full_name": user.full_name, "role": user.role}


app.include_router(jobs.router)
app.include_router(restrictions.router)
app.include_router(vehicle_types.router)
