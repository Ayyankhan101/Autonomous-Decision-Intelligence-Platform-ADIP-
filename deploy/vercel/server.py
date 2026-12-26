"""Entry point of the public JevCity demo on Vercel. Built and sent by `deploy.sh`.

Vercel runs the app as one function: the disk is read-only except the temporary folder, an idle
copy is stopped, and a copy sleeps between requests. So this file

- starts from a copy of the demo databases, with mock feeds and mock Laya only;
- fills the Dashboard with the same open cases at every start, so every copy looks the same;
- moves the simulated clock by the real time that passed since the last request;
- asks for a sign-in, with sessions that every copy accepts and that last 2 hours. Signing out
  works only on the copy that got the request (`HostedStore`).

What visitors change lasts only as long as the copy that they reached. Every case is simulated,
and this is not an emergency service.
"""
import base64
import hashlib
import hmac
import itertools
import json
import os
import secrets
import shutil
import tempfile
import time
from pathlib import Path

# The accounts (salted password hashes) and the key that signs the sessions, made by `logins.py`.
# Without this setting the start fails here, so a mistake cannot publish an open app.
ACCESS = json.loads(os.environ["JEVCITY_DEMO_ACCESS"])
SESSION_KEY = bytes.fromhex(ACCESS["key"])
if len(SESSION_KEY) < 32 or not ACCESS["accounts"]:
    raise RuntimeError("JEVCITY_DEMO_ACCESS needs a key of 32 bytes and an account")

HERE = Path(__file__).resolve().parent
DATA = Path(tempfile.mkdtemp(prefix="jevcity-"))
for name in ("audit.db", "audit-history.db"):
    shutil.copyfile(HERE / "demo" / name, DATA / name)
os.environ.update(
    JEVCITY_FEED_MODE="mock",
    JEVCITY_LAYA_MODE="mock",
    JEVCITY_AUDIT_PATH=str(DATA / "audit.db"),
    JEVCITY_HISTORY_PATH=str(DATA / "audit-history.db"),
    JEVCITY_LOGIN="1",
    JEVCITY_ACCOUNTS_PATH=str(DATA / "accounts.db"),
    JEVCITY_MAX_BODY_BYTES="4400000",  # Vercel refuses larger bodies itself
)
os.environ.setdefault("JEVCITY_RATE_LIMIT", "600")  # per visitor address, see `on_request`

import jevcity.api.access as access_module  # noqa: E402
from adip.auth import route_path  # noqa: E402
import jevcity.history.recorder as recorder_module  # noqa: E402
import jevcity.paths as paths  # noqa: E402
import jevcity.simulation.execution as execution_module  # noqa: E402

paths.VISION_IMAGES = DATA / "images"

# A session here lasts 2 hours, not the 12 of a local run. Signing out is remembered only by the copy
# of the function that got the request (see `HostedStore`), so a cookie that somebody saved keeps
# working on every other copy until it expires. A short life keeps that window small. The only way to
# end every session at once is `deploy.sh --new-logins`.
access_module.SESSION_SECONDS = 2 * 3600


class HostedExecution(execution_module.Execution):
    """One pulse is a quarter of a second. Run the pulses that were missed while asleep."""

    current = None
    most = 40  # ten seconds: a long sleep must not finish every trip at once

    def __init__(self, *args, **kwargs):
        self.pulsed = time.time()
        super().__init__(*args, **kwargs)
        HostedExecution.current = self

    def pulse(self):
        due = int((time.time() - self.pulsed) / 0.25)
        if due < 1:
            return
        self.pulsed = time.time() if due > self.most else self.pulsed + due * 0.25
        for _ in range(min(due, self.most)):
            super().pulse()


class HostedRecorder(recorder_module.HistoryRecorder):
    current = None

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        HostedRecorder.current = self


class HostedStore(access_module._Store):
    """Sessions that need no shared file: the cookie is `name.expiry.nonce.signature`.

    The signature covers the password hash, so new logins end every old session. Signing out
    deletes the cookie, and this copy refuses it from then on. Another copy would still take a
    cookie that somebody had saved, until it expires (2 hours at most, `SESSION_SECONDS` above).
    The same holds for "a new sign-in ends the session that the browser had before"."""

    def __init__(self, path):
        super().__init__(path)
        self._ended: set[str] = set()

    @staticmethod
    def _sign(signed: str, digest: bytes) -> str:
        mac = hmac.new(SESSION_KEY, signed.encode() + b"." + digest, hashlib.sha256).digest()
        return base64.urlsafe_b64encode(mac).rstrip(b"=").decode()

    def new_session(self, username: str, digest: bytes) -> str | None:
        known = self.credentials(username)
        if known is None or not hmac.compare_digest(known[1], digest):
            return None
        expires = int(time.time()) + access_module.SESSION_SECONDS
        signed = f"{username}.{expires}.{secrets.token_urlsafe(9)}"
        return f"{signed}.{self._sign(signed, digest)}"

    def account_for_session(self, token: str) -> access_module.Account | None:
        signed, _, signature = token.rpartition(".")
        parts = signed.rsplit(".", 2)
        known = self.credentials(parts[0]) if len(parts) == 3 else None
        if known is None or token in self._ended:
            return None
        if not hmac.compare_digest(signature.encode(), self._sign(signed, known[1]).encode()):
            return None
        if int(parts[1]) <= time.time():  # a number: the signature is ours
            return None
        username, role, name = next(row for row in self.listing() if row[0] == parts[0])
        return access_module.Account(username=username, name=name, role=access_module.Role(role))

    def end_session(self, token: str) -> None:
        if self.account_for_session(token) is not None:
            self._ended.add(token)


access_module._Store = HostedStore
access_module._hash_token = str  # the store above needs the cookie itself, not its hash
accounts = HostedStore(DATA / "accounts.db")
for account in ACCESS["accounts"]:
    accounts.add(
        account["username"], account["name"], access_module.Role(account["role"]),
        bytes.fromhex(account["salt"]), bytes.fromhex(account["hash"]),
    )
accounts.close()

# `jevcity.api.app` takes both names from these modules when it is imported.
execution_module.Execution = HostedExecution
recorder_module.HistoryRecorder = HostedRecorder

from fastapi import FastAPI, Request  # noqa: E402
from starlette.concurrency import run_in_threadpool  # noqa: E402
from starlette.testclient import TestClient  # noqa: E402

import jevcity.api.app as api  # noqa: E402

app: FastAPI = api.app


def catch_up() -> None:
    execution, recorder = HostedExecution.current, HostedRecorder.current
    with app.state.engine.lock:
        execution.pulse()
        recorder.capture()
    recorder.flush()


@app.middleware("http")
async def on_request(request: Request, call_next):
    # Vercel sets this header itself, so a visitor cannot choose it. Without it every visitor
    # would share one request limit.
    address = request.headers.get("x-real-ip") if os.environ.get("VERCEL") else None
    if address:
        request.scope["client"] = (address, 0)
        request.scope["scheme"] = "https"  # Vercel ends TLS: the session cookie must be Secure
    if route_path(request.scope).startswith("/api") and access_module.COOKIE in request.cookies:
        await run_in_threadpool(catch_up)
    return await call_next(request)


# (type, zone, severity, note, place). FINISHED and MOVING are places that the simulated roads
# reach; the others stay open.
FINISHED = [
    ("accident", "central", "moderate", "two-vehicle collision", (34.0109, 71.57392)),
    ("fire", "north", "moderate", "kitchen fire in a flat", (34.03732, 71.55771)),
    ("accident", "west", "moderate", "motorcycle crash, one injured", (34.00821, 71.49065)),
]
MOVING = [
    ("fire", "central", "severe", "electrical fire in a workshop", (34.01543, 71.5895)),
    ("accident", "south", "moderate", "pedestrian hit at a crossing", (33.96957, 71.54502)),
    ("flood", "west", "moderate", "flooded underpass", (33.99831, 71.49282)),
    ("traffic_spike", "central", "moderate", "broken-down truck in one lane", (33.99516, 71.57981)),
    ("accident", "central", "severe", "pedestrian hit near the market", (34.01604, 71.57517)),
    ("fire", "south", "severe", "market stall on fire", (33.97873, 71.55081)),
    ("accident", "north", "moderate", "van and rickshaw collision", (34.03115, 71.56467)),
]
WAITING = [
    ("flood", "north", "severe", "water entering ground floors", (34.0402, 71.5689)),
    ("flood", "south", "minor", "water on the road", (33.9752, 71.5611)),
    ("traffic_spike", "north", "minor", "short queue at the signal", (34.0331, 71.5702)),
]
# One source per report: the app trusts a source less when it sends many reports in a short time.
SOURCES = {"traffic_spike": "demo-camera", "flood": "demo-water-sensor"}


def fill_dashboard() -> None:
    """The open cases, through the same public API, policy and audit path as any report."""
    # No `with`: the server starts the app itself. The token exists only while this runs, before
    # the first request.
    token = os.environ["ADIP_API_TOKEN"] = secrets.token_hex(32)
    client = TestClient(app, headers={"Authorization": f"Bearer {token}"})

    def post(path: str, **body) -> dict:
        reply = client.post(f"/api/{path}", json=body)
        reply.raise_for_status()
        return reply.json()

    number = itertools.count(1)

    def report(kind, zone, severity, note, place, **more) -> tuple[str, dict]:
        made = post(
            "simulation/incident", incident_type=kind, zone=zone, severity=severity,
            source_id=f"{SOURCES.get(kind, 'demo-caller')}-{next(number):02d}", lat=place[0], lon=place[1], notes=f"[demo seed] {note}", **more,
        )
        decision = client.get(f"/api/decisions/{made['decision_ids'][0]}")
        decision.raise_for_status()
        return made["incident_id"], decision.json()

    def sign(decision: dict, kind: str, reason: str, **more) -> None:
        post(
            "overrides", operator_id="op-demo-sana", decision_id=decision["decision_id"],
            override_type=kind, reason=f"[demo] {reason}", impact_ack=True,
            context_code="SCENE_REPORT", **more,
        )

    def dispatch(case: tuple) -> None:
        _, decision = report(*case)
        if decision["state"] == "HOLD_FOR_HUMAN":
            sign(decision, "ASSIGN_RESOURCES", "caller confirmed the address")

    post("simulation/start", session_seed=2026, scenario_seed=2026)
    post("simulation/execution", speed=1)
    for case in FINISHED:
        dispatch(case)
    with app.state.engine.lock:
        HostedExecution.current.tick(900)  # 15 simulated minutes: these trips end (783 s at most)
    for case in MOVING:  # before WAITING, which takes the units that are left
        dispatch(case)
    _, decision = report("traffic_spike", "west", "minor", "possible duplicate call", (34.0147, 71.4962))
    sign(decision, "DISMISS_INCIDENT", "duplicate of an earlier case")
    incident, _ = report(
        "accident", "central", "severe", "bus and car collision, callers disagree",
        (34.0083, 71.5771), multi_report=True,
    )
    post("simulation/bad-data", mode="conflicting_reports", target_incident_id=incident)
    for case in WAITING:
        report(*case)
    _, decision = report("flood", "east", "moderate", "canal close to overflowing", (34.0088, 71.6379))
    sign(decision, "CHANGE_PRIORITY", "school next to the water", new_priority="HIGH")
    HostedExecution.current.pulsed = time.time()
    catch_up()


try:
    fill_dashboard()
finally:
    os.environ.pop("ADIP_API_TOKEN", None)
