from dataclasses import dataclass
from functools import lru_cache
from typing import Annotated
import uuid

import jwt
import structlog
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWKClient
from jwt.exceptions import PyJWKClientConnectionError, PyJWKClientError, PyJWTError

from app.core.access import Role
from app.core.config import get_settings

log = structlog.get_logger()
_bearer = HTTPBearer(auto_error=False)  # we write the error messages ourselves


@dataclass(frozen=True)
class CurrentUser:
    id: str
    email: str
    role: Role
    org_id: str

    @property
    def user_uuid(self) -> uuid.UUID:
        return uuid.UUID(self.id)

    @property
    def org_uuid(self) -> uuid.UUID:
        return uuid.UUID(self.org_id)


@lru_cache
def _jwk_client() -> PyJWKClient:
    # keys are cached for 5 minutes; an unknown "kid" triggers one refetch (key rotation)
    return PyJWKClient(get_settings().jwks_url, cache_jwk_set=True, lifespan=300, timeout=5)


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> CurrentUser:
    """Verifies signature, issuer, audience and expiry. Declared sync on purpose:
    FastAPI runs it in a thread pool, so the blocking JWKS fetch never stalls the event loop."""
    if credentials is None:
        raise _unauthorized("Missing access token")

    settings = get_settings()
    token = credentials.credentials
    try:
        signing_key = _jwk_client().get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],  # refuses "none" and every other algorithm
            audience=settings.jwt_audience,
            issuer=settings.jwt_issuer,
            options={"require": ["exp", "iat", "sub", "iss", "aud"]},
        )
        return CurrentUser(
            id=str(uuid.UUID(claims["sub"])),
            email=claims["email"],
            role=Role(claims["role"]),
            org_id=str(uuid.UUID(claims["org_id"])),
        )
    except PyJWKClientConnectionError:
        log.error("jwks_unreachable", url=settings.jwks_url)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication service unavailable",
        ) from None
    except (PyJWKClientError, PyJWTError, KeyError, ValueError, TypeError):
        raise _unauthorized("Invalid or expired access token") from None


CurrentUserDep = Annotated[CurrentUser, Depends(get_current_user)]


def require_roles(*allowed: Role):
    """Use as Depends(require_roles(Role.ADMIN, ...)). Roles are re-checked on every request."""

    def checker(user: CurrentUserDep) -> CurrentUser:
        if user.role not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to do this",
            )
        return user

    return checker