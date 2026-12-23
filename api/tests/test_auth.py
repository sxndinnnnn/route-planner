"""Token checks with made-up signing keys. No Supabase needed."""
import json
import time

import jwt
import pytest
from app import auth
from app.main import app
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient

URL = "https://project.test"
KEY = ec.generate_private_key(ec.SECP256R1())
OTHER_KEY = ec.generate_private_key(ec.SECP256R1())


@pytest.fixture(autouse=True)
def project(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", URL + "/")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "sb_publishable_test")
    public = json.loads(jwt.algorithms.ECAlgorithm.to_jwk(KEY.public_key()))
    keys = {"keys": [{**public, "kid": "k1", "alg": "ES256", "use": "sig"}]}
    monkeypatch.setattr(jwt.PyJWKClient, "fetch_data", lambda self: keys)
    auth._signing_keys.cache_clear()
    yield
    auth._signing_keys.cache_clear()


def token(key=KEY, alg="ES256", kid="k1", **changes):
    claims = {"sub": "u1", "aud": "authenticated", "iss": f"{URL}/auth/v1",
              "exp": time.time() + 600, **changes}
    claims = {name: value for name, value in claims.items() if value is not None}
    return jwt.encode(claims, key, algorithm=alg, headers={"kid": kid})


def me(header):
    return TestClient(app).get("/api/me", headers={"Authorization": header} if header else {})


def test_good_token_is_accepted():
    assert auth.verify_token(token())["sub"] == "u1"


@pytest.mark.parametrize("bad", [
    lambda: token(exp=time.time() - 60),
    lambda: token(exp=None),
    lambda: token(aud="anon"),
    lambda: token(iss="https://other.test/auth/v1"),
    lambda: token(key=OTHER_KEY),
    lambda: token(kid="unknown"),
    lambda: token(key="x" * 32, alg="HS256"),
    lambda: token(key=None, alg="none"),
    lambda: "not-a-token",
])
def test_bad_token_is_refused(bad):
    response = me(f"Bearer {bad()}")
    assert response.status_code == 401
    assert response.json()["code"] == "SIGN_IN_REQUIRED"


@pytest.mark.parametrize("header", [None, "Bearer", "Bearer ", "Basic abc"])
def test_missing_token_is_refused(header):
    assert me(header).status_code == 401


def test_every_route_but_health_needs_a_token():
    client = TestClient(app)
    routes = [(method, path) for path, item in app.openapi()["paths"].items() for method in item]
    assert ("delete", "/api/restrictions/{restriction_id}") in routes
    open_routes = [
        (method, path) for method, path in routes
        if client.request(method, path.replace("{restriction_id}", "x")).status_code != 401
        and path != "/api/health"
    ]
    assert open_routes == []


def test_missing_settings_are_named(monkeypatch):
    monkeypatch.delenv("SUPABASE_URL")
    response = me(f"Bearer {token()}")
    assert response.status_code == 503
    assert "SUPABASE_URL" in response.json()["message"]
