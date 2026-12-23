"""Roles, checked through the API and directly against the database.

Needs the local Supabase:  npx supabase start
Skipped when it is not running, unless REQUIRE_SUPABASE=1.
"""
import json
import os
import subprocess
import uuid
from dataclasses import dataclass

import httpx
import pytest
from app import auth
from app.main import app
from conftest import ROOT
from fastapi.testclient import TestClient

PASSWORD = "correct-horse-battery"
CIRCLE = {"name": "Low bridge", "shape": "circle", "radius_m": 80,
          "geometry": {"type": "Point", "coordinates": [79.9, 6.95]}}
ROW = {"name": "Low bridge", "shape": "circle", "radius_m": 80,
       "geom": {"type": "Point", "coordinates": [79.9, 6.95]}}
TRUCK = {"name": "Rigid", "height_m": 3.8, "width_m": 2.5, "length_m": 9, "weight_t": 15}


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


@pytest.fixture(scope="module")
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


@pytest.fixture(scope="module")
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
            sql(supabase, f"delete from restrictions where created_by='{person.id}'")
            httpx.delete(f"{url}/auth/v1/admin/users/{person.id}", headers={"apikey": secret})


@pytest.fixture
def restriction(people):
    row = people["admin"].api("POST", "/api/restrictions", json=CIRCLE).json()
    yield row
    people["admin"].api("DELETE", f"/api/restrictions/{row['id']}")


def refused(response):
    """The database says no, or matches no rows."""
    return response.status_code in (401, 403) or response.json() == []


def test_sign_up_is_closed(supabase):
    response = httpx.post(f"{supabase['API_URL']}/auth/v1/signup",
                          headers={"apikey": supabase["PUBLISHABLE_KEY"]},
                          json={"email": "stranger@example.com", "password": PASSWORD})
    assert response.json()["error_code"] == "signup_disabled"


def test_new_users_are_planners_whatever_their_metadata_says(people):
    body = people["planner"].api("GET", "/api/me").json()
    assert (body["role"], body["full_name"]) == ("planner", "Planner")
    assert people["admin"].api("GET", "/api/me").json()["role"] == "admin"


def test_admin_manages_restrictions_through_the_api(people):
    admin = people["admin"]
    created = admin.api("POST", "/api/restrictions", json=CIRCLE)
    assert created.status_code == 201
    row = created.json()
    assert row["geometry"]["coordinates"] == [79.9, 6.95]
    assert row["created_by"] == admin.id
    path = f"/api/restrictions/{row['id']}"
    assert admin.api("PATCH", path, json={"active": False}).json()["active"] is False
    assert admin.api("DELETE", path).status_code == 204
    assert admin.api("DELETE", path).status_code == 404


def test_planner_reads_but_cannot_write_through_the_api(people, restriction):
    planner, path = people["planner"], f"/api/restrictions/{restriction['id']}"
    assert restriction["id"] in [r["id"] for r in planner.api("GET", "/api/restrictions").json()]
    for response in (planner.api("POST", "/api/restrictions", json=CIRCLE),
                     planner.api("PATCH", path, json={"active": False}),
                     planner.api("DELETE", path)):
        assert (response.status_code, response.json()["code"]) == (403, "FORBIDDEN")


@pytest.mark.parametrize("who", ["planner", "removed", "anonymous"])
def test_only_admins_write_directly_to_the_database(people, restriction, who):
    admin, person, at = people["admin"], people[who], f"eq.{restriction['id']}"
    truck = admin.db("POST", "vehicle_types", {**TRUCK, "name": uuid.uuid4().hex}).json()[0]
    square = {"type": "Polygon", "coordinates": [[[79.9, 6.9], [79.91, 6.9], [79.91, 6.91],
                                                  [79.9, 6.9]]]}
    link = {"restriction_id": restriction["id"], "vehicle_type_id": truck["id"]}
    cut = {"restriction_id": restriction["id"], "geom": square}
    assert admin.db("POST", "restriction_vehicle_types", link).status_code == 201
    assert admin.db("POST", "restriction_cuts", cut).status_code == 201

    for table, body in (("restrictions", ROW), ("restriction_cuts", cut),
                        ("restriction_vehicle_types", link),
                        ("vehicle_types", {**TRUCK, "name": uuid.uuid4().hex})):
        assert person.db("POST", table, body).status_code in (401, 403), table
    assert refused(person.db("PATCH", "restrictions", {"active": False}, id=at))
    assert refused(person.db("PATCH", "vehicle_types", {"height_m": 1}, id=f"eq.{truck['id']}"))
    for table in ("restriction_cuts", "restriction_vehicle_types"):
        assert refused(person.db("DELETE", table, restriction_id=at)), table
        assert len(admin.db("GET", table, restriction_id=at).json()) == 1, table
    assert refused(person.db("DELETE", "restrictions", id=at))
    assert admin.db("GET", "restrictions", id=at).json()[0]["active"] is True


@pytest.mark.parametrize("who", ["removed", "anonymous"])
def test_people_without_a_profile_read_nothing(people, restriction, who):
    for table in ("profiles", "restrictions", "vehicle_types", "restriction_cuts",
                  "restriction_vehicle_types", "jobs", "job_stops", "job_routes"):
        assert refused(people[who].db("GET", table)), table
    if who == "removed":
        response = people[who].api("GET", "/api/restrictions")
        assert response.json()["code"] == "NO_PROFILE"


def test_planner_cannot_promote_anyone_or_see_other_profiles(people):
    planner, admin = people["planner"], people["admin"]
    assert [p["user_id"] for p in planner.db("GET", "profiles").json()] == [planner.id]
    for target in (planner, admin):
        assert refused(planner.db("PATCH", "profiles", {"role": "admin"},
                                  user_id=f"eq.{target.id}"))
    assert planner.db("POST", "profiles", {"user_id": planner.id, "role": "admin"}
                      ).status_code == 403


def test_admin_changes_other_roles_but_not_their_own(people):
    admin, planner = people["admin"], people["planner"]
    for role in ("admin", "planner"):
        changed = admin.db("PATCH", "profiles", {"role": role}, user_id=f"eq.{planner.id}")
        assert changed.json()[0]["role"] == role
        # The same token follows the new role at once.
        assert planner.api("GET", "/api/me").json()["role"] == role
    assert refused(admin.db("PATCH", "profiles", {"role": "planner"}, user_id=f"eq.{admin.id}"))


def test_jobs_are_created_as_oneself_and_never_edited(people):
    planner, admin = people["planner"], people["admin"]
    job = planner.db("POST", "jobs", {"status": "done", "input": {}}).json()[0]
    at = f"eq.{job['id']}"
    stop = {"job_id": job["id"], "ref": "S1", "lat": 6.9, "lon": 79.9, "status": "assigned"}
    assert planner.db("POST", "job_stops", stop).status_code == 201
    assert admin.db("GET", "jobs", id=at).json()[0]["created_by"] == planner.id
    assert admin.db("POST", "job_stops", {**stop, "ref": "S2"}).status_code == 403
    forged = {"status": "done", "input": {}, "created_by": admin.id}
    assert planner.db("POST", "jobs", forged).status_code == 403
    assert planner.db("PATCH", "jobs", {"status": "failed"}, id=at).status_code == 403
    assert planner.db("DELETE", "jobs", id=at).status_code == 403


@pytest.mark.parametrize("change", [
    {"shape": "line", "radius_m": None},
    {"radius_m": None},
    {"radius_m": -5},
    {"shape": "polygon"},
    {"name": "  "},
    {"geometry": {"type": "Point", "coordinates": [6.95, 179.9]}},
    {"shape": "polygon", "radius_m": None, "geometry": {"type": "Polygon", "coordinates": [
        [[79.9, 6.9], [80, 7], [80, 6.9], [79.9, 7], [79.9, 6.9]]]}},
    {"valid_from": "2027-02-01T00:00:00Z", "valid_to": "2027-01-01T00:00:00Z"},
    {"surprise": 1},
])
def test_bad_restrictions_are_refused_with_a_reason(people, change):
    response = people["admin"].api("POST", "/api/restrictions", json={**CIRCLE, **change})
    assert response.status_code == 422
    assert response.json()["message"]
