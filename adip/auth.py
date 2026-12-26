"""Bearer-token check shared by both HTTP surfaces (serving :8100, JevCity :8200).

Opt-in via the ADIP_API_TOKEN environment variable: unset means open dev mode, set means
every guarded request must carry `Authorization: Bearer <token>`, compared in constant time.
A variable that is set but empty stops the start (`check_token_env`).
"""
from __future__ import annotations

import os
import secrets


def route_path(scope) -> str:
    """The path that the router matches: the request path without the server's root path.

    With `uvicorn --root-path /prefix` the prefix is part of `scope["path"]` and the router takes
    it off again before it matches a route. A guard that tests the raw path never sees `/api`."""
    path = scope["path"]
    root = scope.get("root_path", "")
    if root and path.startswith(root):
        if path == root:
            return ""
        if path[len(root)] == "/":
            return path[len(root):]
    return path


def check_token_env() -> None:
    """Refuse to start when `ADIP_API_TOKEN` is set but empty (or only spaces).

    `ADIP_API_TOKEN=$SECRET` with an empty `$SECRET` would otherwise leave the API open without
    a word: only an unset variable means open dev mode."""
    raw = os.environ.get("ADIP_API_TOKEN")
    if raw is not None and not raw.strip():
        raise ValueError(
            "ADIP_API_TOKEN is set but empty: unset it to run without a token, "
            "or give it the secret"
        )


def bearer_ok(authorization: str) -> bool:
    """True when auth is off, or `authorization` is a valid `Bearer <token>` header value."""
    token = os.environ.get("ADIP_API_TOKEN", "")
    if not token:
        return True
    scheme, _, value = authorization.partition(" ")
    # Compare bytes: secrets.compare_digest raises TypeError for non-ASCII str, which a
    # client controls, and that would surface as a 500 instead of a 401.
    return scheme.lower() == "bearer" and secrets.compare_digest(value.encode(), token.encode())
