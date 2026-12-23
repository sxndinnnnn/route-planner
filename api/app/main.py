"""FastAPI entry point. Phase 1: health and an optional benchmark, no login yet."""
from __future__ import annotations

import os

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from .routing.engine import get_engine
from .routing.errors import RoutingError

app = FastAPI(title="Truck-safe routing", docs_url=None, redoc_url=None, openapi_url=None)


@app.exception_handler(RoutingError)
def routing_error(_: Request, exc: RoutingError) -> JSONResponse:
    status = 503 if exc.code == "ROAD_DATA_MISSING" else 422
    return JSONResponse(
        {"code": exc.code, "message": exc.message, "details": exc.details}, status_code=status
    )


@app.exception_handler(RequestValidationError)
def validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
    problems = [
        {"field": ".".join(str(p) for p in e["loc"][1:]), "problem": e["msg"]}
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


# Temporary, for the phase 1 measurements on a Vercel preview. Remove in phase 2.
if os.environ.get("ENABLE_BENCHMARK") == "1":
    from .routers import benchmark

    app.include_router(benchmark.router)
