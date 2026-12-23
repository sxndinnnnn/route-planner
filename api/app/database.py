"""Supabase Data API calls, always made as the signed-in user.

The user's own token goes with every call, so the database applies its row-level
security to the API as well. The API holds no key that bypasses it.
"""
from __future__ import annotations

import os
from functools import lru_cache
from typing import Any

import httpx

from .errors import ApiError

TIMEOUT_S = 15.0
PAGE_SIZE = 1000  # Supabase never returns more rows than this at once


def setting(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise ApiError(
            503, "NOT_CONFIGURED", f"The server is missing its {name} setting. Tell your admin."
        )
    return value


def supabase_url() -> str:
    return setting("SUPABASE_URL").rstrip("/")


@lru_cache(maxsize=1)
def _client() -> httpx.Client:
    return httpx.Client(timeout=TIMEOUT_S)


def _error(response: httpx.Response) -> ApiError:
    try:
        body = response.json()
    except ValueError:
        body = {}
    code = str(body.get("code", ""))
    if response.status_code == 401:
        return ApiError(401, "SIGN_IN_REQUIRED", "Your session has ended. Sign in again.")
    if code == "42501":
        return ApiError(403, "FORBIDDEN", "Your role does not allow this.")
    if code == "23505":
        return ApiError(409, "ALREADY_EXISTS", "Something with that name already exists.")
    if code == "23503":
        return ApiError(422, "INVALID_INPUT", "A truck type in this list no longer exists.")
    if code.startswith(("22", "23")):
        return ApiError(422, "INVALID_INPUT", "The database refused these values.")
    return ApiError(503, "DATABASE_UNAVAILABLE", "The database did not respond. Try again.")


class Database:
    def __init__(self, token: str) -> None:
        self._token = token

    def request(
        self, method: str, table: str, params: dict[str, str] | None = None, body: Any = None
    ) -> Any:
        try:
            response = _client().request(
                method,
                f"{supabase_url()}/rest/v1/{table}",
                params=params,
                json=body,
                headers={
                    # Accepts a publishable key (sb_publishable_...) or a legacy anon key.
                    "apikey": setting("SUPABASE_ANON_KEY"),
                    "Authorization": f"Bearer {self._token}",
                    "Prefer": "return=representation",
                },
            )
        except httpx.HTTPError as exc:
            raise ApiError(
                503, "DATABASE_UNAVAILABLE", "The database did not respond. Try again."
            ) from exc
        if response.is_error:
            raise _error(response)
        return response.json()

    def select_all(self, table: str, params: dict[str, str]) -> list[dict[str, Any]]:
        """Every row. A cut-off list of restrictions would send trucks down blocked roads."""
        rows: list[dict[str, Any]] = []
        while True:
            page = self.request(
                "GET", table, {**params, "limit": str(PAGE_SIZE), "offset": str(len(rows))}
            )
            rows += page
            if len(page) < PAGE_SIZE:
                return rows

    def call(self, function: str, arguments: dict[str, Any]) -> Any:
        return self.request("POST", f"rpc/{function}", body=arguments)
