"""Short 422 answers, shared by both ADIP FastAPI surfaces (serving :8100, JevCity :8200).

FastAPI's own 422 body has one entry for every error, and each entry repeats the rejected
input. A request with many unknown fields made an answer that was ten times larger than the
request and blocked the event loop while it was built, and input that cannot be written as
JSON (a lone surrogate, very deep nesting) turned the 422 into a 500. So the answer here has
at most `MAX_ERRORS` entries, each with `type`, `loc` and `msg` only: never the input. If
anything still fails while the answer is built, the caller gets a plain 422.
"""
from __future__ import annotations

from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

MAX_ERRORS = 20
_MAX_TEXT = 200


def _text(value: Any, limit: int = _MAX_TEXT) -> str:
    """A short string that can always be written as UTF-8 (a lone surrogate becomes `?`)."""
    return str(value).encode("utf-8", "replace").decode("utf-8")[:limit]


def _summary(errors: list[dict]) -> list[dict]:
    return [
        {
            "type": _text(error.get("type", ""), 80),
            "loc": [
                part if isinstance(part, int) else _text(part, 80) for part in error.get("loc", ())
            ],
            "msg": _text(error.get("msg", "")),
        }
        for error in errors[:MAX_ERRORS]
    ]


def install_json_safe_validation_handler(app: FastAPI) -> None:
    """Replace the default 422 handler. The body keeps FastAPI's `{"detail": [...]}` shape;
    only the first `MAX_ERRORS` errors are listed, without the input that was rejected."""

    @app.exception_handler(RequestValidationError)
    async def _validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
        try:
            return JSONResponse(status_code=422, content={"detail": _summary(exc.errors())})
        except Exception:  # noqa: BLE001 - whatever went wrong, the caller still earned a 422
            return JSONResponse(
                status_code=422,
                content={"detail": [{"type": "invalid_request", "loc": ["body"],
                                     "msg": "The request is not valid."}]},
            )
