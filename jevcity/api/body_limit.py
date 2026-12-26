"""Size limit for the body of an `/api` request, counted on the bytes that arrive.

A `Content-Length` over the limit is refused with 413 before the route runs. A body without a
length (chunked) or with a length that is too small is counted while the route reads it, and the
read stops with 413 at the first byte over the limit. This is a plain ASGI layer: it never reads
the body itself, so a request that the guard refuses (limit, sign-in, token) buffers nothing.
"""
from __future__ import annotations

import json

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from adip.auth import route_path

JSON_BODY_LIMIT = 64 * 1024  # every JSON route except the image upload
IMAGE_PATH = "/api/images"  # the one route that carries a picture (base64) and has its own limit
TOO_LARGE = "request body too large"
_BODY = json.dumps({"detail": TOO_LARGE}).encode()


class _TooLarge(Exception):
    """Raised inside the route when the body is longer than its limit."""


class BodyLimit:
    def __init__(self, app: ASGIApp, *, image_limit: int, json_limit: int = JSON_BODY_LIMIT) -> None:
        self.app = app
        self.image_limit = image_limit
        self.json_limit = min(json_limit, image_limit)

    def limit_for(self, scope: Scope) -> int | None:
        path = route_path(scope)
        if not path.startswith("/api"):
            return None
        if scope["method"] == "POST" and path == IMAGE_PATH:
            return self.image_limit
        return self.json_limit

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        limit = self.limit_for(scope) if scope["type"] == "http" else None
        if limit is None:
            await self.app(scope, receive, send)
            return
        declared = dict(scope["headers"]).get(b"content-length", b"")
        if declared.isdigit() and int(declared) > limit:
            await JSONResponse({"detail": TOO_LARGE}, status_code=413)(scope, receive, send)
            return
        seen = 0
        exceeded = False
        answered = False

        async def counted() -> Message:
            nonlocal seen, exceeded
            message = await receive()
            if message["type"] == "http.request":
                seen += len(message.get("body", b""))
                if seen > limit:
                    exceeded = True
                    raise _TooLarge
            return message

        async def answer(message: Message) -> None:
            # FastAPI turns any error while it reads the body into a 400, and a framework may
            # wrap the error: whatever the route answers after the limit was passed becomes 413.
            nonlocal answered
            if not exceeded:
                await send(message)
            elif message["type"] == "http.response.start":
                await send({
                    "type": "http.response.start", "status": 413,
                    "headers": [(b"content-type", b"application/json"),
                                (b"content-length", str(len(_BODY)).encode())],
                })
            elif message["type"] == "http.response.body" and not answered:
                answered = True
                await send({"type": "http.response.body", "body": _BODY})

        try:
            await self.app(scope, counted, answer)
        except BaseException:
            if not exceeded or answered:
                raise
            await JSONResponse({"detail": TOO_LARGE}, status_code=413)(scope, receive, send)
