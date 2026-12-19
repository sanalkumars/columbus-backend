from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.core.access import Classification, Role, allowed_classifications
from app.core.security import CurrentUser, CurrentUserDep, require_roles

router = APIRouter(prefix="/v1", tags=["me"])


class MeResponse(BaseModel):
    id: str
    email: str
    role: Role
    org_id: str
    allowed_classifications: list[Classification]


@router.get("/me", response_model=MeResponse)
def me(user: CurrentUserDep) -> MeResponse:
    """Who the service believes you are, straight from your verified token."""
    return MeResponse(
        id=user.id,
        email=user.email,
        role=user.role,
        org_id=user.org_id,
        allowed_classifications=sorted(allowed_classifications(user.role)),
    )


@router.get("/roles-test")  # TEMPORARY: delete after testing
def roles_test(
    user: Annotated[CurrentUser, Depends(require_roles(Role.ADMIN, Role.MANAGER, Role.HR))],
) -> dict[str, str]:
    return {"ok": "true", "role": user.role}