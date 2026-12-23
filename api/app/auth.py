"""Who is calling, and what they may do.

Tokens are checked here against the project's public signing keys, without a call
to Supabase. The role is read from the database on every request, so removing or
demoting someone takes effect at once.
"""
from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from typing import Annotated, Any

import jwt
from fastapi import Depends, Header, Request

from .database import Database, supabase_url
from .errors import ApiError
from .logs import note

# HS256 is left out on purpose: checking it would need the project's signing secret here.
ALGORITHMS = ["ES256", "RS256"]
KEY_CACHE_S = 600  # as long as Supabase caches them, so key rotation keeps working
CLOCK_SKEW_S = 10


@dataclass(frozen=True)
class User:
    id: str
    email: str
    full_name: str
    role: str
    db: Database


@lru_cache(maxsize=1)
def _signing_keys(url: str) -> jwt.PyJWKClient:
    return jwt.PyJWKClient(f"{url}/auth/v1/.well-known/jwks.json", lifespan=KEY_CACHE_S, timeout=10)


def verify_token(token: str) -> dict[str, Any]:
    url = supabase_url()
    try:
        if jwt.get_unverified_header(token).get("alg") not in ALGORITHMS:
            raise jwt.InvalidAlgorithmError("unsupported algorithm")
        return jwt.decode(
            token,
            _signing_keys(url).get_signing_key_from_jwt(token).key,
            algorithms=ALGORITHMS,
            audience="authenticated",
            issuer=f"{url}/auth/v1",
            leeway=CLOCK_SKEW_S,
            options={"require": ["exp", "sub", "aud", "iss"]},
        )
    except jwt.PyJWKClientConnectionError as exc:
        raise ApiError(503, "LOGIN_UNAVAILABLE", "Login could not be checked. Try again.") from exc
    except jwt.PyJWTError as exc:
        raise ApiError(
            401, "SIGN_IN_REQUIRED", "Your session is not valid. Sign in again."
        ) from exc


def current_user(request: Request, authorization: Annotated[str, Header()] = "") -> User:
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise ApiError(401, "SIGN_IN_REQUIRED", "Sign in first.")
    claims = verify_token(token)
    note(request, user=claims["sub"])
    db = Database(token)
    profiles = db.request(
        "GET", "profiles", {"user_id": f"eq.{claims['sub']}", "select": "full_name,role"}
    )
    if not profiles:
        raise ApiError(403, "NO_PROFILE", "Your account has no access. Ask an admin.")
    return User(id=claims["sub"], email=claims.get("email", ""), db=db, **profiles[0])


CurrentUser = Annotated[User, Depends(current_user)]


def admin_user(user: CurrentUser) -> User:
    if user.role != "admin":
        raise ApiError(403, "FORBIDDEN", "Only admins can do this.")
    return user


AdminUser = Annotated[User, Depends(admin_user)]
