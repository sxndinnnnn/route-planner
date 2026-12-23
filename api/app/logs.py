"""One JSON line per request, for the hosting provider's log viewer.

Never log tokens, emails, stop names or places: only ids, sizes, timings and codes.
"""
from __future__ import annotations

import json
import logging
import time
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

from fastapi import Request, Response
from fastapi.responses import JSONResponse

log = logging.getLogger("truck_routing")


def set_up() -> None:
    log.setLevel(logging.INFO)
    log.propagate = False  # the host has its own handler, which would repeat every line
    if not log.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(message)s"))
        log.addHandler(handler)
    # httpx logs every database address, which holds user ids and filters.
    logging.getLogger("httpx").setLevel(logging.WARNING)


async def log_request(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    request_id = uuid.uuid4().hex[:12]
    request.state.log = {}
    started = time.perf_counter()
    error = None
    try:
        response = await call_next(request)
    except Exception as exc:
        error = exc
        response = JSONResponse(
            {"code": "SERVER_ERROR",
             "message": f"Something went wrong on the server. Tell your admin this code: "
                        f"{request_id}.",
             "details": {"request_id": request_id}},
            status_code=500,
        )
    route = request.scope.get("route")
    entry: dict[str, Any] = {
        "request_id": request_id,
        "method": request.method,
        "path": getattr(route, "path", "unknown"),
        "status": response.status_code,
        "ms": round((time.perf_counter() - started) * 1000),
        **request.state.log,
    }
    log.log(
        logging.ERROR if response.status_code >= 500 else logging.INFO,
        json.dumps(entry), exc_info=error,
    )
    response.headers["X-Request-Id"] = request_id
    return response


def note(request: Request, **values: Any) -> None:
    """Add something to this request's log line."""
    request.state.log.update(values)
