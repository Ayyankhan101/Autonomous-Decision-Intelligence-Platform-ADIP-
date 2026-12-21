#!/usr/bin/env python3
"""Seed a LOCAL JevCity API with labelled demo incidents so there is data to browse.

    scripts/run_live.sh --demo                     # terminal 1: server with a demo audit DB
    uv run python scripts/seed_demo.py             # terminal 2: shows the plan, sends nothing
    uv run python scripts/seed_demo.py --yes       # sends it
    uv run python scripts/seed_demo.py --yes --rounds 3

It uses only the public API: incident reports, operator overrides and the resolve action, so
every record goes through the same guardrail and audit path as a real one. Each incident is
labelled (`source_id` "demo-seed", notes start with "[demo seed]") so it can never be mistaken
for a real report. It refuses any host that is not loopback.

The audit log is append-only and permanent: seeded entries cannot be deleted from the database
the server uses. Point the server at a demo database (`scripts/run_live.sh --demo`).
Incidents live in server memory, so after a restart the dashboard is empty until you seed again;
the audit log keeps the history and ids continue from where they stopped.
"""
from __future__ import annotations

import argparse
import ipaddress
import json
import random
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlparse

OPERATOR = "op-demo-seed"
SOURCE_ID = "demo-seed"
# Zone centroids, mirroring jevcity/geo.py (Peshawar).
ZONES = {
    "central": (34.007, 71.575),
    "north": (34.036, 71.565),
    "south": (33.979, 71.565),
    "east": (34.010, 71.640),
    "west": (34.015, 71.495),
}
# (incident_type, zone, severity, multi_report, outcome, label)
# outcome: resolve = dispatch if held, then close | dismiss = false alarm |
#          dispatch = dispatch and leave open | leave = leave as the guardrail decided
PLAN = [
    ("fire", "north", "severe", False, "resolve", "structure fire, put out"),
    ("accident", "central", "moderate", False, "resolve", "two-vehicle collision, cleared"),
    ("accident", "east", "severe", True, "resolve", "multi-vehicle crash, injured transported"),
    ("flood", "south", "severe", False, "resolve", "flooded underpass, water pumped out"),
    ("traffic_spike", "central", "moderate", False, "resolve", "blocked junction, traffic moving"),
    ("fire", "west", "moderate", False, "resolve", "shop fire, contained"),
    ("accident", "west", "minor", False, "resolve", "minor collision, no injuries"),
    ("flood", "east", "moderate", False, "resolve", "road under water, receded"),
    ("traffic_spike", "north", "minor", False, "resolve", "slow traffic, cleared"),
    ("accident", "south", "moderate", False, "resolve", "motorcycle crash, one injured"),
    ("fire", "central", "severe", False, "resolve", "market fire, extinguished"),
    ("flood", "west", "severe", True, "resolve", "drain overflow, water pumped out"),
    ("accident", "central", "severe", True, "resolve", "bus and car collision, cleared"),
    ("traffic_spike", "east", "moderate", False, "resolve", "procession blocking road, dispersed"),
    ("fire", "east", "minor", False, "dismiss", "smoke report, false alarm"),
    ("accident", "north", "minor", False, "dismiss", "duplicate report, false alarm"),
    ("flood", "central", "minor", False, "dismiss", "puddle report, false alarm"),
    ("traffic_spike", "south", "minor", False, "dismiss", "sensor glitch, false alarm"),
    ("fire", "central", "severe", False, "dispatch", "fire in progress, truck en route"),
    ("accident", "north", "severe", False, "dispatch", "serious crash, units en route"),
    ("flood", "south", "moderate", False, "dispatch", "rising water, flood unit en route"),
    ("traffic_spike", "east", "severe", False, "dispatch", "major jam, traffic unit en route"),
    ("fire", "west", "moderate", False, "leave", "reported fire, awaiting review"),
    ("accident", "east", "moderate", False, "leave", "reported crash, awaiting review"),
    ("flood", "north", "severe", False, "leave", "reported flooding, awaiting review"),
    ("accident", "south", "severe", True, "leave", "multiple reports of a crash"),
    ("fire", "south", "minor", False, "leave", "small fire report"),
    ("traffic_spike", "west", "moderate", False, "leave", "congestion report"),
]


class Api:
    def __init__(self, base: str) -> None:
        self.base = base.rstrip("/")
        self.sent = 0

    def call(self, method: str, path: str, body: dict | None = None) -> tuple[int, dict]:
        data = json.dumps(body).encode() if body is not None else None
        for attempt in range(8):
            req = urllib.request.Request(self.base + path, data=data, method=method,
                                         headers={"Content-Type": "application/json"})
            try:
                with urllib.request.urlopen(req, timeout=120) as r:
                    self.sent += 1
                    return r.status, json.loads(r.read() or b"{}")
            except urllib.error.HTTPError as e:
                if e.code == 429 and attempt < 7:  # rate limited: wait as the server asks
                    time.sleep(int(e.headers.get("Retry-After", "2")) + 0.2)
                    continue
                self.sent += 1
                try:
                    return e.code, json.loads(e.read() or b"{}")
                except ValueError:
                    return e.code, {}
        raise RuntimeError("rate limited too many times")


def point(zone: str, rng: random.Random) -> tuple[float, float]:
    lat, lon = ZONES[zone]
    return round(lat + rng.uniform(-0.010, 0.010), 5), round(lon + rng.uniform(-0.010, 0.010), 5)


def run(api: Api, rounds: int, seed: int) -> dict:
    rng = random.Random(seed)
    tally: dict[str, int] = {}

    def count(key: str) -> None:
        tally[key] = tally.get(key, 0) + 1

    for rnd in range(rounds):
        for kind, zone, sev, multi, outcome, label in PLAN:
            if rnd and outcome == "dispatch":
                outcome = "resolve"  # only the first round leaves units deployed, so some stay free
            lat, lon = point(zone, rng)
            st, rep = api.call("POST", "/api/simulation/incident", {
                "incident_type": kind, "zone": zone, "severity": sev, "multi_report": multi,
                "source_id": SOURCE_ID, "lat": lat, "lon": lon,
                "notes": f"[demo seed] {label}",
            })
            if st != 200:
                count(f"report failed ({st})")
                print(f"  report {kind}/{zone}/{sev} -> HTTP {st} {rep}", file=sys.stderr)
                continue
            iid = rep["incident_id"]
            _, dec = api.call("GET", f"/api/decisions/{rep['decision_ids'][0]}")
            ack = {"impact_ack": True, "context_code": "SCENE_REPORT"}

            def override(kind_: str, reason: str, did: str) -> tuple[int, dict]:
                return api.call("POST", "/api/overrides", {
                    "operator_id": OPERATOR, "decision_id": did, "override_type": kind_,
                    "reason": f"demo seed: {reason}", **ack})

            if outcome == "dismiss":
                st, _ = override("DISMISS_INCIDENT", "reviewed, false alarm", dec["decision_id"])
                count("dismissed" if st == 200 else f"dismiss failed ({st})")
                continue
            has_unit = bool(dec["assigned_resource_ids"])
            if outcome in ("resolve", "dispatch") and dec["state"] == "HOLD_FOR_HUMAN":
                st, ov = override("ASSIGN_RESOURCES", "operator confirms dispatch", dec["decision_id"])
                if st == 200:  # check the unit really was assigned (a shortage assigns none)
                    _, nd = api.call("GET", f"/api/decisions/{ov['decision_id']}")
                    has_unit = bool(nd.get("assigned_resource_ids"))
                count("operator dispatched a unit" if has_unit
                      else f"dispatch gave no unit (HTTP {st}; shortage or refusal)")
            if outcome == "resolve":
                st, _ = api.call("POST", f"/api/incidents/{iid}/resolve", {
                    "operator_id": OPERATOR, "reason": "demo seed: units back at station"})
                count("resolved" if st == 200 else f"resolve failed ({st})")
            elif outcome == "dispatch":
                count("left open, unit deployed" if has_unit else "left open, no unit available")
            else:
                count("left open, " + dec["state"].lower())
    return tally


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--base-url", default="http://127.0.0.1:8200")
    ap.add_argument("--rounds", type=int, default=1, help="repeat the plan (28 incidents per round)")
    ap.add_argument("--seed", type=int, default=2026, help="coordinate jitter seed")
    ap.add_argument("--yes", action="store_true", help="send it; without this only the plan is shown")
    a = ap.parse_args()

    host = urlparse(a.base_url).hostname or ""
    try:
        loopback = ipaddress.ip_address(host).is_loopback
    except ValueError:
        loopback = host == "localhost"
    if not loopback:
        print(f"refusing {a.base_url}: this seeds a LOCAL server only (loopback host).", file=sys.stderr)
        return 2
    if not 1 <= a.rounds <= 10:
        print("--rounds must be 1 to 10", file=sys.stderr)
        return 2

    api = Api(a.base_url)
    try:
        _, state = api.call("GET", "/api/state")
    except (urllib.error.URLError, OSError) as e:
        print(f"no server at {a.base_url}: {e}. Start one with scripts/run_live.sh --demo", file=sys.stderr)
        return 1
    n = len(PLAN) * a.rounds
    print(f"server {a.base_url}: laya={state.get('laya_mode')} feeds={state.get('feed_mode')} "
          f"incidents now={state.get('incident_count')}")
    kinds: dict[str, int] = {}
    for *_, outcome, _label in PLAN:
        n_out = 1 if outcome == "dispatch" else a.rounds  # dispatch only in round 1
        kinds[outcome] = kinds.get(outcome, 0) + n_out
        if outcome == "dispatch" and a.rounds > 1:
            kinds["resolve"] = kinds.get("resolve", 0) + a.rounds - 1
    print(f"plan: {n} incidents, by outcome: {kinds}")
    if not a.yes:
        print("dry run: nothing sent. The audit log is permanent, so use a demo database "
              "(scripts/run_live.sh --demo), then add --yes.")
        return 0

    tally = run(api, a.rounds, a.seed)
    print("\nresult:")
    for k, v in sorted(tally.items()):
        print(f"  {v:3d}  {k}")
    _, inc = api.call("GET", "/api/incidents")
    _, ver = api.call("GET", "/api/audit/verify")
    _, st2 = api.call("GET", "/api/state")
    lifecycles: dict[str, int] = {}
    for i in inc.get("incidents", []):
        lifecycles[i["lifecycle"]] = lifecycles.get(i["lifecycle"], 0) + 1
    print(f"incidents in session: {st2.get('incident_count')} {lifecycles}")
    print(f"units available: {st2.get('available_resources')}")
    print(f"audit chain intact: {ver.get('ok')}")
    return 0 if ver.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
