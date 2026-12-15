from __future__ import annotations

import argparse
import json
import os
import socket
from pathlib import Path
from tempfile import mkdtemp

from dashboard.e2e.pilot_restart import pilot, read_json


def check(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def capture(base: str, output: Path, filename: str, endpoint: str):
    body = read_json(base, endpoint)
    (output / filename).write_text(json.dumps(body, indent=2) + "\n")
    return body


def show(label: str, value) -> None:
    print(f"{label} | {value}", flush=True)


def demonstrate(base: str, output: Path, expect_route: bool) -> tuple[str, dict, dict]:
    state = capture(base, output, "state.json", "/api/state")
    check(state["laya_mode"] == "mock", "Laya advice must be mock in this demo")
    incidents = capture(base, output, "incidents.json", "/api/incidents")["incidents"]
    weather = next(row for row in incidents if row["provenance"]["kind"] == "external_inference")
    weather_source = weather["provenance"]
    check(bool(weather_source["observed_at"] and weather_source["retrieved_at"]), "Missing weather provenance")
    show("Recorded observation", f"{weather_source['source_id']} → {weather['incident_id']}")

    incident_id = next(row["incident_id"] for row in incidents if row["provenance"]["kind"] == "simulation")
    path = f"/api/incidents/{incident_id}"
    snapshot = capture(base, output, "incident.json", path)
    incident = snapshot["incident"]
    decision = snapshot["latest_decision"]
    decision_id = decision["decision_id"]
    check(decision["incident_id"] == incident_id, "Decision links to a different incident")
    check(capture(base, output, "decision.json", f"/api/decisions/{decision_id}") == decision,
          "Decision API disagrees with incident API")
    source = incident["provenance"]
    show("Simulated report", f"{source['report_id']} → {incident_id} → {decision_id}")
    severity = decision["signals"]["severity"]
    show("Severity classifier", f"{severity['prediction']} · confidence {severity['confidence']:.2%}")
    show("Mock LayA advice", decision["laya"]["suggested_priority"])
    rules = ", ".join(decision["matched_rules"])
    show("Deterministic policy", f"{decision['state']} · {decision['priority']} · {rules}")

    assigned = decision["assigned_resource_ids"]
    check(bool(assigned) and assigned == incident["assigned_resource_ids"], "Assignments disagree")
    resources = capture(base, output, "resources.json", "/api/resources")["resources"]
    unit = next(resource for resource in resources if resource["resource_id"] == assigned[0])
    check(unit["assigned_incident_id"] == incident_id, "Unit ledger links to a different incident")
    show("Simulated allocation", f"{unit['resource_id']} · {unit['type']} · {unit['status']}")
    route = capture(base, output, "route.json", f"{path}/routes/{unit['resource_id']}")
    if expect_route:
        check(route["status"] == "ok", f"OSRM route unavailable: {route['reason']}")
        check(route["provider"] == "OSRM" and route["resource_id"] == unit["resource_id"]
              and route["incident_id"] == incident_id, "Route identity mismatch")
        geometry = route["geometry"]
        points = geometry["coordinates"]
        check(geometry["type"] == "LineString" and len(points) > 2
              and route["distance_m"] > 0 and route["duration_s"] > 0, "Missing road geometry or metrics")
        show("OSRM road route", f"{len(points)} points · {route['distance_m'] / 1000:.2f} km"
             f" · {route['duration_s'] / 60:.1f} min estimated")
    else:
        check(route["status"] == "unavailable" and route["geometry"] is None, "Unexpected route data")
        show("Road route unavailable", route["reason"])

    entries = capture(base, output, "audit.json", "/api/audit")["entries"]
    entry = next(row for row in entries if row["decision_id"] == decision_id)
    verify = capture(base, output, "audit-verify.json", "/api/audit/verify")
    check(entry["incident_id"] == incident_id and entry["after_state"] == decision["state"]
          and verify["ok"], "Decision audit linkage or hash verification failed")
    show("Audit", f"{entry['action']} · {verify['entry_count']} entries · chain intact")
    return path, snapshot, verify


def main() -> None:
    parser = argparse.ArgumentParser(description="Demonstrate Civic with a restartable local fixture server.")
    parser.add_argument("--osrm-port", type=int, help="Require a road route from this loopback OSRM port")
    parser.add_argument("--walkthrough", action="store_true", help="Pause before restart and shutdown")
    args = parser.parse_args()
    if args.osrm_port is not None and not 1 <= args.osrm_port <= 65535:
        parser.error("--osrm-port must be between 1 and 65535")
    output = Path(mkdtemp(prefix="civic-backend-demo-"))
    show("Evidence directory", output)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    env = os.environ | {
        "JEVCITY_TEST_AUDIT_PATH": str(output / "audit.db"),
        "JEVCITY_TEST_PILOT_PORT": str(port),
        "JEVCITY_STAGING_LIVE_FEEDS": "0",
        "JEVCITY_TEST_PILOT_SOCKET": "",
        "JEVCITY_TEST_OSRM_PORT": str(args.osrm_port or ""),
    }
    with pilot(env, base, output / "server-before.log") as original:
        show("Civic review", f"{base}/dashboard?mode=pilot")
        path, before, verify = demonstrate(base, output, args.osrm_port is not None)
        if args.walkthrough:
            input("Press Enter to restart the isolated backend… ")
        original.kill()
        original.wait()
    with pilot(env, base, output / "server-after.log") as restarted:
        after = capture(base, output, "incident-after-restart.json", path)
        restored = capture(base, output, "audit-verify-after-restart.json", "/api/audit/verify")
        restored_entries = capture(base, output, "audit-after-restart.json", "/api/audit")
        check(restarted.pid != original.pid and before == after and verify == restored
              and restored_entries == json.loads((output / "audit.json").read_text()),
              "Incident, decision, or audit changed after restart")
        show("PASS restart", "Same incident, decision, audit entries, and chain verification")
        if args.walkthrough:
            input("Reload the same Civic review URL. Press Enter to stop the demo… ")


if __name__ == "__main__":
    main()
