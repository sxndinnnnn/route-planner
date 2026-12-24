"""People in a running local Supabase, for tests that need the real database.

Start it with:  npx supabase start
These tests are skipped when it is not running, unless REQUIRE_SUPABASE=1.
"""
from __future__ import annotations

import json
import os
import subprocess
import uuid
from dataclasses import dataclass
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app import auth
from app.main import app

ROOT = Path(__file__).resolve().parents[2]
PASSWORD = uuid.uuid4().hex  # a new one each run
TRUCK = {"height_m": 3.8, "width_m": 2.5, "length_m": 9, "weight_t": 15}


@dataclass
class Person:
    id: str
    token: str
    url: str
    key: str

    def api(self, method, path, **kwargs):
        return TestClient(app).request(
            method, path, headers={"Authorization": f"Bearer {self.token}"}, **kwargs)

    def db(self, method, table, body=None, **params):
        """Straight to the Supabase Data API, as anyone with a login can do."""
        headers = {"apikey": self.key, "Prefer": "return=representation"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        return httpx.request(method, f"{self.url}/rest/v1/{table}", params=params, json=body,
                             headers=headers)


@pytest.fixture(scope="session")
def supabase():
    try:
        out = subprocess.run(["npx", "--yes", "supabase", "status", "-o", "json"], cwd=ROOT,
                             capture_output=True, text=True, timeout=60, check=True).stdout
        status = json.loads(out[out.index("{"):out.rindex("}") + 1])
        assert status["API_URL"].startswith("http://127.0.0.1:")  # never a hosted project
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        if os.environ.get("REQUIRE_SUPABASE") == "1":
            raise
        pytest.skip(f"local Supabase is not running ({type(exc).__name__})")
    with pytest.MonkeyPatch.context() as patch:
        patch.setenv("SUPABASE_URL", status["API_URL"])
        patch.setenv("SUPABASE_ANON_KEY", status["PUBLISHABLE_KEY"])
        auth._signing_keys.cache_clear()
        yield status
    auth._signing_keys.cache_clear()


def sql(status, statement):
    subprocess.run(["docker", "exec", "supabase_db_route-planner", "psql", "-qU", "postgres",
                    "-v", "ON_ERROR_STOP=1", "-c", statement], check=True, capture_output=True)


@pytest.fixture(scope="session")
def people(supabase):
    url, key, secret = (supabase[k] for k in ("API_URL", "PUBLISHABLE_KEY", "SECRET_KEY"))
    made = {}
    for role in ("admin", "planner", "removed"):
        email = f"{role}-{uuid.uuid4().hex[:8]}@example.com"
        created = httpx.post(f"{url}/auth/v1/admin/users", headers={"apikey": secret}, json={
            "email": email, "password": PASSWORD, "email_confirm": True,
            "user_metadata": {"full_name": role.title(), "role": "admin"}})
        created.raise_for_status()
        signed_in = httpx.post(f"{url}/auth/v1/token?grant_type=password",
                               headers={"apikey": key}, json={"email": email, "password": PASSWORD})
        signed_in.raise_for_status()
        made[role] = Person(created.json()["id"], signed_in.json()["access_token"], url, key)
    sql(supabase, f"update profiles set role='admin' where user_id='{made['admin'].id}'")
    sql(supabase, f"delete from profiles where user_id='{made['removed'].id}'")
    made["anonymous"] = Person("", "", url, key)
    yield made
    for person in made.values():
        if person.id:
            sql(supabase, f"delete from jobs where created_by='{person.id}'")
            sql(supabase, f"delete from restrictions where created_by='{person.id}'")
            httpx.delete(f"{url}/auth/v1/admin/users/{person.id}", headers={"apikey": secret})
