from enum import StrEnum


class Role(StrEnum):
    ADMIN = "admin"
    MANAGER = "manager"
    HR = "hr"
    EMPLOYEE = "employee"


class Classification(StrEnum):
    EXTERNAL = "external"
    INTERNAL = "internal"
    CONFIDENTIAL = "confidential"


UPLOADER_ROLES = frozenset({Role.ADMIN, Role.MANAGER, Role.HR})

_READABLE: dict[Role, frozenset[Classification]] = {
    Role.ADMIN: frozenset(Classification),
    Role.MANAGER: frozenset(Classification),
    Role.HR: frozenset(Classification),
    Role.EMPLOYEE: frozenset({Classification.EXTERNAL, Classification.INTERNAL}),
}


def allowed_classifications(role: Role) -> frozenset[Classification]:
    """The classifications a role may read. An unknown role gets nothing."""
    return _READABLE.get(role, frozenset())


def can_upload(role: Role) -> bool:
    return role in UPLOADER_ROLES