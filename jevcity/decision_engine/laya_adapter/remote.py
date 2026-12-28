"""Laya on AWS Lambda (`deploy/aws/laya`), for a server that cannot run the model itself.

Live mode uses it when JEVCITY_LAYA_FUNCTION is set. The function has no public address. AWS runs it
only for a request that is signed with an access key, and that key may do nothing else.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from functools import cache

DEVICE = "aws-lambda-cpu"
# The adapter waits this long for an answer: the browser stops waiting for a report after 10 seconds.
REMOTE_TIMEOUT_S = 8.0
# A request itself may take longer, because a cold start loads the model.
REQUEST_TIMEOUT_S = 50.0
# Every question of a case goes to its own copy of the function, so an answer takes a third of the time.
COPIES = 3
# Seconds that a warm-up keeps its copy busy, so that the next one has to reach another copy.
WARM_HOLD_S = 1.0
RETRY_AFTER_S = 0.5


def _hmac(key: bytes, text: str) -> bytes:
    return hmac.new(key, text.encode(), hashlib.sha256).digest()


def sign(
    method: str, path: str, query: str, headers: dict[str, str], body: bytes,
    *, region: str, service: str, key_id: str, secret: str,
) -> str:
    """The Authorization header of AWS Signature Version 4. `headers` has lower-case names, with
    `host` and `x-amz-date`; `path` and `query` are already encoded the way AWS wants."""
    names = ";".join(sorted(headers))
    lines = "".join(f"{name}:{headers[name].strip()}\n" for name in sorted(headers))
    request = "\n".join([method, path, query, lines, names, hashlib.sha256(body).hexdigest()])
    moment = headers["x-amz-date"]
    scope = f"{moment[:8]}/{region}/{service}/aws4_request"
    text = "\n".join(["AWS4-HMAC-SHA256", moment, scope, hashlib.sha256(request.encode()).hexdigest()])
    key = f"AWS4{secret}".encode()
    for part in scope.split("/"):
        key = _hmac(key, part)
    signature = _hmac(key, text).hex()
    return f"AWS4-HMAC-SHA256 Credential={key_id}/{scope}, SignedHeaders={names}, Signature={signature}"


class RemoteLaya:
    """Takes the place of the agent of `laya_mlx`: the same questions in, the same answers out."""

    def __init__(self, function: str, region: str, key_id: str, secret: str) -> None:
        self.host = f"lambda.{region}.amazonaws.com"
        self.path = f"/2015-03-31/functions/{function}/invocations"
        self._signer = {"region": region, "service": "lambda", "key_id": key_id, "secret": secret}
        self._pool = ThreadPoolExecutor(COPIES, thread_name_prefix="laya-on-aws")
        self._turn = threading.Lock()  # a warm-up next to a question would start copies that nobody needs
        # What the records name as the source of an answer. The function sends the exact model.
        self.served_by = {"checkpoint": function, "runtime": "aws-lambda", "device": DEVICE}

    def predict(self, text: str, questions: dict) -> dict:
        events = [{"state": text, "questions": {name: q}} for name, q in questions.items()]
        replies = self._at_once(events, wait=REMOTE_TIMEOUT_S)
        return {"answers": {name: a for reply in replies for name, a in reply["answers"].items()}}

    def warm(self) -> None:
        """Return when the model is in memory. Raises when it does not start."""
        self._at_once([{"warm": WARM_HOLD_S}] * COPIES, wait=REQUEST_TIMEOUT_S)

    def _at_once(self, events: list[dict], *, wait: float) -> list[dict]:
        if not self._turn.acquire(timeout=wait):  # nobody waits for this answer any more: do not ask
            raise TimeoutError("the model on AWS was busy")
        try:
            replies = list(self._pool.map(self._invoke, events))
        finally:
            self._turn.release()
        self.served_by = {name: str(replies[0]["served_by"][name]) for name in self.served_by}
        return replies

    def _invoke(self, event: dict) -> dict:
        try:
            return self._send(event)
        except urllib.error.URLError as exc:  # no connection, or AWS refused: a moment later it may work
            if isinstance(exc.reason, TimeoutError):
                raise
            time.sleep(RETRY_AFTER_S)
            return self._send(event)

    def _send(self, event: dict) -> dict:
        body = json.dumps(event).encode()
        headers = {
            "content-type": "application/json",
            "host": self.host,
            "x-amz-date": datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ"),
        }
        headers["authorization"] = sign("POST", self.path, "", headers, body, **self._signer)
        request = urllib.request.Request(f"https://{self.host}{self.path}", body, headers)
        with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_S) as reply:
            failed = reply.headers.get("X-Amz-Function-Error")
            result = json.load(reply)
        if failed:
            raise RuntimeError(f"Laya on AWS failed: {result.get('errorType', failed)}")
        return result


@cache
def remote_laya() -> RemoteLaya | None:
    """The function from the settings of this server, or None. A half-made setting stops the start."""
    function = os.environ.get("JEVCITY_LAYA_FUNCTION", "").strip()
    if not function:
        return None
    return RemoteLaya(
        function, os.environ["JEVCITY_LAYA_REGION"],
        os.environ["JEVCITY_LAYA_KEY_ID"], os.environ["JEVCITY_LAYA_SECRET"],
    )
