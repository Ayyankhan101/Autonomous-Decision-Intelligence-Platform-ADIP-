"""JSON-safe 422 responses, shared by both ADIP FastAPI surfaces (serving :8100, JevCity :8200).

FastAPI's 422 body echoes the rejected input. Python's JSON parser accepts the literals
NaN, Infinity and -Infinity, so a request such as `{"lat": NaN}` is echoed back as a
non-finite float, and the response encoder (allow_nan=False) raises: the client got a
500 or a dropped connection instead of the 422 it earned.
"""
from __future__ import annotations

import math
from typing import Any

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


def _json_safe(value: Any) -> Any:
    if isinstance(value, float) and not math.isfinite(value):
        return "NaN" if math.isnan(value) else ("Infinity" if value > 0 else "-Infinity")
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_json_safe(item) for item in value]
    return value


def install_json_safe_validation_handler(app: FastAPI) -> None:
    """Replace the default 422 handler. The body keeps FastAPI's `{"detail": [...]}` shape;
    only non-finite floats in the echoed input are turned into strings."""

    @app.exception_handler(RequestValidationError)
    async def _validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
        return JSONResponse(
            status_code=422, content={"detail": _json_safe(jsonable_encoder(exc.errors()))}
        )
