"""Errors a planner can act on. The API turns these into {code, message, details}."""
from __future__ import annotations

from typing import Any


class RoutingError(Exception):
    def __init__(self, code: str, message: str, **details: Any) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details
