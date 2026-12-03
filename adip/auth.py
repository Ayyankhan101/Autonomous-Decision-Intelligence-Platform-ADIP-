"""Bearer-token check shared by both HTTP surfaces (serving :8100, JevCity :8200).

Opt-in via the ADIP_API_TOKEN environment variable: unset means open dev mode, set means
every guarded request must carry `Authorization: Bearer <token>`, compared in constant time.
"""
from __future__ import annotations

import os
import secrets


def bearer_ok(authorization: str) -> bool:
    """True when auth is off, or `authorization` is a valid `Bearer <token>` header value."""
    token = os.environ.get("ADIP_API_TOKEN", "")
    if not token:
        return True
    scheme, _, value = authorization.partition(" ")
    # Compare bytes: secrets.compare_digest raises TypeError for non-ASCII str, which a
    # client controls, and that would surface as a 500 instead of a 401.
    return scheme.lower() == "bearer" and secrets.compare_digest(value.encode(), token.encode())
