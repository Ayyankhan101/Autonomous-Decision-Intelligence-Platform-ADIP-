"""Entry point of the public JevCity demo.

The live setup runs it as one process on AWS, behind Vercel (`deploy/aws/deploy.sh`). It can also run on
Vercel as a function (`deploy.sh` in this folder). There the disk is read-only except the
temporary folder, an idle copy is stopped, and a copy sleeps between requests. So this file

- starts from a copy of the demo databases, with simulated cases;
- reads six real public feeds beside the simulation, for information only (JEVCITY_CONTEXT_FEEDS);
- asks the real Laya model on AWS about new cases when JEVCITY_LAYA_FUNCTION is set (`deploy/aws/laya`).
  Laya's answers are simulated without that setting, for the first cases, when the model does not start,
  and when somebody presses the switch;
- fills the Dashboard with the same open cases at every start, so every copy looks the same, and puts
  the waiting ones back after a visitor's own start or reset, so the demo is never empty;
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
import signal
import tempfile
import threading
import time
from pathlib import Path

# The accounts (salted password hashes) and the key that signs the sessions, made by `logins.py`.
# Without this setting the start fails here, so a mistake cannot publish an open app.
ACCESS = json.loads(os.environ["JEVCITY_DEMO_ACCESS"])
SESSION_KEY = bytes.fromhex(ACCESS["key"])
if len(SESSION_KEY) < 32 or not ACCESS["accounts"]:
    raise RuntimeError("JEVCITY_DEMO_ACCESS needs a key of 32 bytes and an account")

HERE = Path(__file__).resolve().parent
# Every answer of the app names the copy that gave it, so that two copies at once can be seen from outside.
COPY = secrets.token_hex(4)
# Set on an always-on host that Vercel forwards /api to. Vercel adds this key to every request, so
# the host answers nobody else, and the headers that Vercel sets can be trusted there. A function on
# Vercel can read the same setting, but nothing adds the key to its requests, so it does not ask for it.
FORWARD_KEY = "" if os.environ.get("VERCEL") else os.environ.get("JEVCITY_FORWARD_KEY", "")
# Seconds without a visitor after which the process ends, on a host that starts it again. 0 is never.
IDLE_RESTART = float(os.environ.get("JEVCITY_IDLE_RESTART", "0"))
last_visit: float | None = None
DATA = Path(tempfile.mkdtemp(prefix="jevcity-"))
for name in ("audit.db", "audit-history.db"):
    shutil.copyfile(HERE / "demo" / name, DATA / name)
os.environ.update(
    JEVCITY_FEED_MODE="mock",
    JEVCITY_CONTEXT_FEEDS="1",  # the real public feeds beside the simulation, for information only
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
from jevcity.decision_engine.laya_adapter.remote import remote_laya  # noqa: E402

paths.VISION_IMAGES = DATA / "images"

# A session here lasts 2 hours, not the 12 of a local run. Signing out is remembered only in the memory
# of the process that got the request (see `HostedStore`), so a cookie that somebody saved works again
# after a restart, or on another copy, until it expires. A short life keeps that window small. To end
# every session at once, make a new session key: `deploy/aws/deploy.sh` for the live setup,
# `deploy/vercel/deploy.sh --new-logins` for the function.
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

from fastapi import FastAPI, Request, Response  # noqa: E402
from starlette.concurrency import run_in_threadpool  # noqa: E402
from starlette.middleware.gzip import GZipMiddleware  # noqa: E402
from starlette.testclient import TestClient  # noqa: E402

import jevcity.api.app as api  # noqa: E402

app: FastAPI = api.app
# The page asks for about 190 KB every 1.5 seconds. Not every host packs the answers itself.
app.add_middleware(GZipMiddleware, minimum_size=1000, compresslevel=5)


def catch_up() -> None:
    execution, recorder = HostedExecution.current, HostedRecorder.current
    with app.state.engine.lock:
        execution.pulse()
        recorder.capture()
    recorder.flush()


def keep_laya_ready() -> None:
    """AWS takes the model out of memory some minutes after the last question, and loading it again
    takes longer than an answer may. So ask for it while somebody is here."""
    while True:
        here = last_visit is not None and time.monotonic() - last_visit < 300
        if here:
            try:
                remote_laya().warm()
            except Exception as exc:  # a decision then fails closed, and the page says so
                print(f"Laya on AWS did not start: {type(exc).__name__}", flush=True)
        time.sleep(240 if here else 2)


def is_stale(now: float) -> bool:
    """Somebody was here, and nobody has been here for a while: the demo needs a fresh start."""
    return IDLE_RESTART > 0 and last_visit is not None and now - last_visit >= IDLE_RESTART


def end_when_stale() -> None:
    while not is_stale(time.monotonic()):
        time.sleep(15)
    os.kill(os.getpid(), signal.SIGTERM)  # uvicorn finishes the open requests first


@app.middleware("http")
async def on_request(request: Request, call_next):
    global last_visit
    if FORWARD_KEY:
        given = request.headers.get("x-jevcity-key", "")
        if not hmac.compare_digest(given.encode(), FORWARD_KEY.encode()):
            return Response(status_code=404)
        last_visit = time.monotonic()
        # The name that the visitor sees. The app compares it with the Origin of a sign-in.
        host = request.headers.get("x-forwarded-host", "").encode("latin-1")
        request.scope["headers"] = [
            pair for pair in request.scope["headers"] if pair[0] != b"host"
        ] + [(b"host", host)]
    # Vercel sets these headers itself, so a visitor cannot choose them. Without them every visitor
    # would share one request limit. An always-on host replaces the first one with an address of
    # Vercel, and adds to the end of the second one.
    address = request.headers.get("x-real-ip") if os.environ.get("VERCEL") else None
    if FORWARD_KEY:
        address = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    if address:
        request.scope["client"] = (address, 0)
        request.scope["scheme"] = "https"  # Vercel ends TLS: the session cookie must be Secure
    path = route_path(request.scope)
    start_page = path in ("/", "/index.html")
    if start_page:
        # The ETag of a file is made of its date and its length. Vercel gives every file the same
        # date, and the start page of the next version is often as long as this one. A browser that
        # asks "is it still the same?" would keep the old page, whose scripts are gone. Vercel's own
        # network compares the ETag of the answer too, so it is taken off below.
        request.scope["headers"] = [
            pair for pair in request.scope["headers"]
            if pair[0] not in (b"if-none-match", b"if-modified-since")
        ]
    if path.startswith("/api") and access_module.COOKIE in request.cookies:
        await run_in_threadpool(catch_up)
    response = await call_next(request)
    if path in ("/api/simulation/start", "/api/simulation/reset") and response.status_code == 200:
        try:
            await run_in_threadpool(refill)  # before the answer: the Presenter sends its report after it
        except Exception as exc:  # the start itself worked, so the visitor can go on
            print(f"The open cases are not back: {type(exc).__name__}: {exc}", flush=True)
    if start_page:
        for name in ("etag", "last-modified"):
            if name in response.headers:
                del response.headers[name]
    response.headers["X-JevCity-Copy"] = COPY
    return response


# (type, zone, severity, note, place). FINISHED and MOVING are places that the simulated roads
# reach. WAITING cases stay open, because a minor case gets no unit.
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
    ("flood", "north", "severe", "water entering ground floors", (34.0402, 71.5689)),
]
WAITING = [
    ("flood", "south", "minor", "water on the road", (33.9752, 71.5611)),
    ("traffic_spike", "north", "minor", "short queue at the signal", (34.0331, 71.5502)),
    ("accident", "east", "minor", "car scraped a wall, nobody hurt", (34.0110, 71.6330)),
    ("accident", "south", "minor", "two motorcycles touched, no injury", (33.9810, 71.5720)),
    ("accident", "west", "minor", "bicycle hit a parked car", (34.0160, 71.5030)),
    ("accident", "north", "minor", "small bump at a petrol station", (34.0391, 71.5511)),
    ("fire", "west", "minor", "rubbish burning beside the road", (34.0185, 71.4861)),
    ("fire", "east", "minor", "small fire in a waste bin", (34.0125, 71.6421)),
    ("fire", "south", "minor", "smoke from a kitchen, already out", (33.9862, 71.5533)),
    ("flood", "east", "minor", "blocked drain on a side street", (34.0045, 71.6250)),
    ("flood", "west", "minor", "burst water pipe", (34.0065, 71.5010)),
    ("flood", "north", "minor", "standing water after rain", (34.0420, 71.5810)),
    ("traffic_spike", "east", "minor", "slow traffic near a school", (34.0190, 71.6480)),
    ("traffic_spike", "south", "minor", "slow traffic on market day", (33.9680, 71.5400)),
    ("accident", "west", "minor", "rickshaw stuck on the kerb", (34.0240, 71.4960)),
    ("fire", "north", "minor", "burning smell near a transformer", (34.0450, 71.5600)),
    ("fire", "central", "minor", "smoke from a food stall", (34.0170, 71.5930)),
    ("flood", "south", "minor", "water in an underpass, still passable", (33.9640, 71.5700)),
    ("fire", "west", "minor", "smoke from a roadside oven", (34.0110, 71.4850)),
    ("accident", "south", "minor", "van reversed into a gate", (33.9900, 71.5450)),
    ("traffic_spike", "west", "minor", "parked truck narrows the road", (34.0100, 71.5120)),
]
# Its two reports do not match, so it waits for a person. Only one: the app would trust the second
# reporter less after more of them, and then also in the Presenter's own scenario.
DISAGREEING = ("accident", "east", "moderate", "callers disagree about the place", (34.0180, 71.6300))
# One source per report: the app trusts a source less when it sends many reports in a short time.
SOURCES = {"traffic_spike": "demo-camera", "flood": "demo-water-sensor"}


filled_session: int | None = None


def refill() -> None:
    """A start or a reset clears every case. Put back those that stay open and leave every unit free,
    through the same policy and audit path as any report. A visitor waits for this, so it does without
    the public API, and Laya's answers are simulated: the model on AWS takes a second or more for each."""
    global filled_session
    engine = app.state.engine
    with engine.lock:
        session = HostedExecution.current.session
        if filled_session == session:
            return  # another visitor started at the same moment
        laya, engine.adapter = engine.adapter, api.LayaAdapter(mode=api.LayaMode.MOCK)
        try:
            for number, (kind, zone, severity, note, place) in enumerate([*WAITING, DISAGREEING], 1):
                engine.simulation.inject_incident(
                    kind, zone, severity, source_id=f"{SOURCES.get(kind, 'demo-caller')}-w{number:02d}",
                    notes=f"[demo seed] {note}", lat=place[0], lon=place[1], multi_report=number > len(WAITING),
                )
                engine.process_pending()
        finally:
            engine.adapter = laya
        if laya.mode is not api.LayaMode.MOCK:  # the real model gave none of these answers
            app.state.laya_switched_after["decision"] = engine.decision_history[-1]
        filled_session = session


def fill_dashboard() -> None:
    """The open cases, through the same public API, policy and audit path as any report."""
    # No `with`: the server starts the app itself. The token exists only while this runs, before
    # the first request.
    token = os.environ["ADIP_API_TOKEN"] = secrets.token_hex(32)
    client = TestClient(app, headers={"Authorization": f"Bearer {token}", "X-JevCity-Key": FORWARD_KEY})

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

    post("simulation/start", session_seed=2026, scenario_seed=2026)  # `on_request` adds the WAITING cases
    post("simulation/execution", speed=1)
    for case in FINISHED:
        dispatch(case)
    with app.state.engine.lock:
        HostedExecution.current.tick(900)  # 15 simulated minutes: these trips end (783 s at most)
    for case in MOVING:
        dispatch(case)
    _, decision = report("traffic_spike", "west", "minor", "possible duplicate call", (34.0147, 71.4962))
    sign(decision, "DISMISS_INCIDENT", "duplicate of an earlier case")
    incident, _ = report(
        "accident", "central", "severe", "bus and car collision, callers disagree",
        (34.0083, 71.5771), multi_report=True,
    )
    post("simulation/bad-data", mode="conflicting_reports", target_incident_id=incident)
    _, decision = report("flood", "east", "moderate", "canal close to overflowing", (34.0088, 71.6379))
    sign(decision, "CHANGE_PRIORITY", "school next to the water", new_priority="HIGH")
    if remote_laya() is not None:  # only now, so that the cases above are the same at every start
        reply = client.post("/api/simulation/laya-mode", json={"mode": "live"})
        if reply.is_error:
            print(f"Laya stays simulated: {reply.text}", flush=True)
    HostedExecution.current.pulsed = time.time()
    catch_up()


try:
    fill_dashboard()
finally:
    os.environ.pop("ADIP_API_TOKEN", None)
last_visit = None  # filling the Dashboard was not a visit
if IDLE_RESTART > 0:
    threading.Thread(target=end_when_stale, daemon=True).start()
if remote_laya() is not None:
    threading.Thread(target=keep_laya_ready, daemon=True).start()
