"""Contract for sign-in and roles (`/api/auth/*`). The rules that use it are in `jevcity/api/access.py`."""
from __future__ import annotations

from enum import Enum

from pydantic import BaseModel, ConfigDict, Field, SecretStr


class Role(str, Enum):
    ADMIN = "admin"
    MANAGER = "manager"
    OPERATOR = "operator"
    REVIEWER = "reviewer"
    AUDITOR = "auditor"


class Permission(str, Enum):
    REPORT = "report"
    """Create an incident report, and add an image to one."""
    DECIDE = "decide"
    """Sign a decision: approve, change, reject, or ask for another check."""
    RESOLVE = "resolve"
    """Close an incident."""
    POLICY = "policy"
    """Change the policy position."""
    SIMULATE = "simulate"
    """Control the simulation, the AI modes and the feeds."""
    VERIFY = "verify"
    """Run the checks of the audit chain."""


class Account(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str
    name: str
    role: Role


class RoleInfo(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Role
    name: str
    permissions: list[Permission]


class AccessResponse(BaseModel):
    """With `login_required` false the app is an open demo: no account, and every action is allowed."""

    model_config = ConfigDict(extra="forbid")

    login_required: bool
    user: Account | None = None
    permissions: list[Permission] = Field(default_factory=list)
    roles: list[RoleInfo] = Field(default_factory=list)


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str = Field(min_length=1, max_length=64)
    # SecretStr, so that a password never appears in a log line or a validation error.
    password: SecretStr = Field(min_length=1, max_length=256)
