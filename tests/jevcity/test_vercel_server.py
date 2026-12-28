"""The entry point of the public demo (`deploy/vercel/server.py`), run the way Vercel runs it: one
process that imports `server`. The test stages the folder that `deploy.sh` sends. The demo databases
and the built pages are not in the repository, so it uses two empty databases and a tiny page.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PASSWORD = "correct horse battery"

LOGIN = """
import json, sys, time
sys.path.insert(0, sys.argv[1])
import server
from starlette.testclient import TestClient

client = TestClient(server.app, base_url="http://demo.test")
reply = client.post("/api/auth/login", json={"username": "admin", "password": sys.argv[2]},
                    headers={"Origin": "http://demo.test"})
cookie = reply.cookies.get("jevcity_session")
print(json.dumps({
    "status": reply.status_code,
    "set_cookie": reply.headers.get("set-cookie", ""),
    "expires_in": int(cookie.rsplit(".", 3)[1]) - time.time() if cookie else None,
}))
"""

# Vercel gives every file the same date, so a new page of the same length has the same ETag. A browser
# that has the page of an earlier version sends these two headers.
START_PAGE = """
import hashlib, json, os, sys
sys.path.insert(0, sys.argv[1])
page = os.path.join(sys.argv[1], "dashboard", "dist", "index.html")

def publish(text):
    with open(page, "w") as file:
        file.write(text)
    os.utime(page, (1540000000, 1540000000))

publish("<p>new</p>")
import server
from starlette.testclient import TestClient

client = TestClient(server.app, base_url="http://demo.test")
etag = '"' + hashlib.md5(b"1540000000.0-10").hexdigest() + '"'
new = client.get("/", headers={"If-None-Match": etag, "If-Modified-Since": "Sat, 20 Oct 2018 01:46:40 GMT"})
copies = {client.get(path).headers.get("x-jevcity-copy") for path in ("/", "/api/auth/session")}
compared = [name for name in ("etag", "last-modified") if name in new.headers]
print(json.dumps({"status": new.status_code, "text": new.text, "compared": compared, "copies": list(copies)}))
"""


# On an always-on host Vercel forwards /api there. It adds the key, the address of the visitor and the
# name that the visitor sees. The host itself has another name. Its own proxy puts one address of
# Vercel in X-Real-IP, the same for everybody, and adds addresses behind the visitor's.
FORWARDED = """
import json, sys
sys.path.insert(0, sys.argv[1])
import server
from starlette.testclient import TestClient

client = TestClient(server.app, base_url="http://host.test")

def sign_in(password="wrong", address="203.0.113.1", origin="https://site.test", key="the-key"):
    headers = {"Origin": origin, "X-Real-IP": "198.51.100.7",
               "X-Forwarded-For": f"{address}, 198.51.100.7", "X-Forwarded-Host": "site.test", "X-JevCity-Key": key}
    if key is None:
        del headers["X-JevCity-Key"]
    return client.post("/api/auth/login", json={"username": "admin", "password": password}, headers=headers)

good = sign_in(sys.argv[2])
token = good.cookies.get("jevcity_session")
data = client.get("/api/dashboard", headers={"X-JevCity-Key": "the-key", "X-Forwarded-Host": "site.test",
                                             "Cookie": f"jevcity_session={token}"})
client.cookies.clear()
print(json.dumps({
    "good": good.status_code,
    "data": [data.status_code, data.headers.get("content-encoding"), "incidents" in data.text],
    "secure": "; secure" in good.headers.get("set-cookie", "").lower(),
    "no_key": sign_in(sys.argv[2], key=None).status_code,
    "wrong_key": sign_in(sys.argv[2], key="another").status_code,
    "other_site": sign_in(sys.argv[2], origin="https://evil.test").status_code,
    "guesses": [sign_in().status_code for _ in range(6)],
    "other_visitor": sign_in(sys.argv[2], address="203.0.113.2").status_code,
}))
"""

# A host that never sleeps would keep the demo that the last visitor left, where most trips have ended.
# So the server starts again when nobody has visited for some time. The host's own health check asks
# without the key all the time, and that is not a visit.
STALE = """
import json, sys, time
sys.path.insert(0, sys.argv[1])
import server
from starlette.testclient import TestClient

client = TestClient(server.app, base_url="http://host.test")
later = lambda seconds: server.is_stale(time.monotonic() + seconds)
seen = {"nobody_came": later(9000)}
client.get("/api/auth/me")
seen["health_check"] = later(9000)
client.get("/api/auth/me", headers={"X-JevCity-Key": "the-key", "X-Forwarded-Host": "site.test"})
seen["soon"], seen["late"] = later(3000), later(3700)
print(json.dumps(seen))
"""

# The real public feeds run beside the simulation, which stays a simulation.
REAL_FEEDS = """
import json, sys
sys.path.insert(0, sys.argv[1])
import server

manager = server.app.state.feed_manager
print(json.dumps({"feeds": [feed.name for feed in manager.pollers], "mode": server.os.environ["JEVCITY_FEED_MODE"]}))
"""

# With the Laya model on AWS the server uses it for new cases, unless it does not start. It is asked for
# again as soon as there is a visitor, because AWS may have taken it out of memory by then.
REAL_LAYA = """
import json, os, sys, threading, time
sys.path.insert(0, sys.argv[1])
from jevcity.decision_engine.laya_adapter.remote import RemoteLaya

asked, works = threading.Event(), os.environ["JEVCITY_LAYA_FUNCTION"] != "broken"
def warm(self):
    asked.set()
    if not works:
        raise OSError("no route")
RemoteLaya.warm = warm
import server
from starlette.testclient import TestClient

at_start = asked.is_set()
asked.clear()
client = TestClient(server.app, base_url="http://host.test", headers={"X-JevCity-Key": "the-key", "X-Forwarded-Host": "site.test"})
before = asked.wait(3)
client.post("/api/auth/login", json={"username": "admin", "password": sys.argv[2]}, headers={"Origin": "https://site.test"})
origin = {"Origin": "https://site.test", "Cookie": "jevcity_session=" + client.cookies.get("jevcity_session", "")}
state = client.get("/api/state", headers=origin).json()
devices = {row["laya"]["device"] for row in client.get("/api/decisions", headers=origin).json()["decisions"]}
after = asked.wait(5)
switch = lambda mode: client.post("/api/simulation/laya-mode", json={"mode": mode}, headers=origin).status_code
client.post("/api/simulation/start", json={}, headers=origin)
refilled = {row["laya"]["device"] for row in client.get("/api/decisions", headers=origin).json()["decisions"]}
after_start = client.get("/api/state", headers=origin).json()
kept, answered = after_start["laya_mode"], after_start["last_laya_status"]
print(json.dumps({"at_start": at_start, "before": before, "after": after, "mode": state["laya_mode"], "on": state["laya_live_on"],
                  "devices": sorted(devices), "refilled": sorted(refilled), "kept": kept, "answered": answered, "simulated": switch("mock"), "real": switch("live")}))
"""

# The Presenter and the reset button start a new session, which clears every case. The demo must not be
# empty after that, and the Presenter needs its units, whatever else is open.
CASES = """
import json, sys
sys.path.insert(0, sys.argv[1])
import server
from starlette.testclient import TestClient

client = TestClient(server.app, base_url="http://demo.test", headers={"Origin": "http://demo.test"})
client.post("/api/auth/login", json={"username": "admin", "password": sys.argv[2]})

def post(path, **body):
    reply = client.post(f"/api/simulation/{path}", json=body)
    reply.raise_for_status()
    return reply.json()

def still_open():
    server.HostedExecution.current.tick(3600)
    return sum(row["lifecycle"] != "resolved" for row in client.get("/api/incidents").json()["incidents"])

def present(**report):
    post("start", session_seed=42, scenario_seed=7)
    before = [unit["resource_id"] for unit in client.get("/api/resources").json()["resources"] if unit["status"] != "available"]
    made = post("incident", source_id="operator-01", **report)
    decision = client.get(f"/api/decisions/{made['decision_ids'][0]}").json()
    post("execution", speed=4)
    return {"taken": before, "state": decision["state"], "rules": decision["matched_rules"],
            "units": decision["assigned_resource_ids"], "open": still_open()}

places = [(row["lat"], row["lon"]) for row in client.get("/api/incidents").json()["incidents"]]
seen = {"start": still_open(), "same_place": len(places) - len(set(places))}
seen["A"] = present(incident_type="fire", zone="north", severity="severe", lat=34.0325, lon=71.5679)
seen["B"] = present(incident_type="accident", zone="central", severity="moderate", lat=34.007, lon=71.575, multi_report=True)
post("reset")
seen["reset"] = still_open()
server.refill()
seen["twice"] = still_open()
server.WAITING = None  # a refill that fails must not turn a start that worked into an error
post("start")
print(json.dumps(seen))
"""


def run_site(tmp_path, script: str, **settings: str) -> dict:
    """Stage the folder, run the script in it as its own process, and return what it printed."""
    from jevcity.api.access import hash_password

    site = tmp_path / "site"
    (site / "demo").mkdir(parents=True)
    (site / "dashboard" / "dist").mkdir(parents=True)
    shutil.copyfile(ROOT / "deploy" / "vercel" / "server.py", site / "server.py")
    for folder in ("jevcity", "adip", "vision", "datasets/jevcity", "dashboard/src/data"):
        shutil.copytree(ROOT / folder, site / folder, ignore=shutil.ignore_patterns("__pycache__"))
    for name in ("audit.db", "audit-history.db"):
        (site / "demo" / name).touch()
    salt, digest = hash_password(PASSWORD)
    access = {"key": os.urandom(32).hex(), "accounts": [{
        "username": "admin", "name": "Admin", "role": "admin",
        "salt": salt.hex(), "hash": digest.hex(),
    }]}
    env = {
        # Windows cannot open a socket without SYSTEMROOT, so only this app's own settings are left out.
        **{name: value for name, value in os.environ.items() if not name.startswith(("JEVCITY_", "ADIP_"))},
        "PYTHONPATH": str(site), "PYTHONDONTWRITEBYTECODE": "1",
        "TMPDIR": str(tmp_path),  # the copy of the demo makes its working folder here
        "JEVCITY_DEMO_ACCESS": json.dumps(access),
        **settings,
    }
    done = subprocess.run(
        [sys.executable, "-c", script, str(site), PASSWORD],
        cwd=site, env=env, capture_output=True, text=True, timeout=120,
    )
    assert done.returncode == 0, done.stderr[-2000:]
    return json.loads(done.stdout.strip().splitlines()[-1])


def test_a_hosted_session_lasts_two_hours(tmp_path):
    result = run_site(tmp_path, LOGIN)
    assert result["status"] == 200
    assert "Max-Age=7200" in result["set_cookie"]
    assert 7000 < result["expires_in"] <= 7200  # the signed expiry agrees with the cookie


def test_a_returning_browser_gets_the_new_start_page(tmp_path):
    result = run_site(tmp_path, START_PAGE)
    assert (result["status"], result["text"]) == (200, "<p>new</p>")
    # Vercel's own network compares them too, and answers "not changed" without the text.
    assert result["compared"] == []


def test_every_answer_names_the_copy_that_gave_it(tmp_path):
    # Vercel can run several copies, each with its own simulation. This is how to see that it did.
    copies = run_site(tmp_path, START_PAGE)["copies"]
    assert len(copies) == 1 and copies[0]


def test_an_always_on_host_answers_only_what_vercel_forwards(tmp_path):
    result = run_site(tmp_path, FORWARDED, JEVCITY_FORWARD_KEY="the-key")
    assert result["good"] == 200 and result["secure"]
    # The page asks for this answer every 1.5 seconds. It is about 190 KB, and about 25 KB when packed.
    assert result["data"] == [200, "gzip", True]
    assert (result["no_key"], result["wrong_key"]) == (404, 404)
    assert result["other_site"] == 403
    # Too many wrong passwords lock out the visitor who sent them, not everybody.
    assert result["guesses"] == [401] * 5 + [429]
    assert result["other_visitor"] == 200


def test_the_function_on_vercel_does_not_ask_for_the_key(tmp_path):
    # The key stays in the settings of the Vercel project after `deploy.sh --forward`. A function that is
    # deployed later reads it too, but there nothing adds the key to a request.
    result = run_site(tmp_path, START_PAGE, VERCEL="1", JEVCITY_FORWARD_KEY="the-key")
    assert (result["status"], result["text"]) == (200, "<p>new</p>")


def test_an_always_on_host_starts_again_when_the_visitors_have_left(tmp_path):
    seen = run_site(tmp_path, STALE, JEVCITY_FORWARD_KEY="the-key", JEVCITY_IDLE_RESTART="3600")
    assert seen == {"nobody_came": False, "health_check": False, "soon": False, "late": True}


def test_no_restart_without_the_setting(tmp_path):
    (tmp_path / "a").mkdir()
    assert run_site(tmp_path / "a", STALE, JEVCITY_FORWARD_KEY="the-key")["late"] is False


def test_the_site_has_the_real_feeds_beside_the_simulation(tmp_path):
    assert run_site(tmp_path, REAL_FEEDS) == {
        "feeds": ["weather", "air_quality", "flood_forecast", "seismic", "gdacs", "eonet"], "mode": "mock",
    }


def _with_laya_on_aws(tmp_path, function: str) -> dict:
    return run_site(
        tmp_path, REAL_LAYA, JEVCITY_FORWARD_KEY="the-key", JEVCITY_LAYA_FUNCTION=function,
        JEVCITY_LAYA_REGION="nowhere", JEVCITY_LAYA_KEY_ID="id", JEVCITY_LAYA_SECRET="secret",
    )


def test_the_real_model_answers_new_cases_when_it_is_on_aws(tmp_path):
    seen = _with_laya_on_aws(tmp_path, "laya")
    assert (seen["at_start"], seen["before"], seen["after"]) == (True, False, True)  # nobody there, no cost
    assert (seen["mode"], seen["on"]) == ("live", "aws")
    assert seen["devices"] == ["simulated"]  # the first cases are the same at every start
    # So are those after a visitor's own start: twenty questions to the model would take half a minute.
    assert (seen["refilled"], seen["kept"]) == (["simulated"], "live")
    assert seen["answered"] is None  # the page must not say that the real model gave them
    assert (seen["simulated"], seen["real"]) == (200, 200)


def test_twenty_cases_stay_open_whatever_a_visitor_starts(tmp_path):
    seen = run_site(tmp_path, CASES)
    assert min(seen["start"], seen["reset"], seen["A"]["open"], seen["B"]["open"]) >= 20
    assert seen["same_place"] == 0
    assert seen["twice"] == seen["reset"]  # two visitors at the same moment do not double the cases
    # The scenarios of the Presenter still go the way that their story tells.
    assert (seen["A"]["taken"], seen["B"]["taken"]) == ([], [])
    assert (seen["A"]["state"], len(seen["A"]["units"])) == ("AUTO_APPROVED", 1)
    assert seen["B"]["state"] == "HOLD_FOR_HUMAN"
    assert "R-TRUST-DOWNWEIGHT-01" not in seen["B"]["rules"]


def test_the_site_starts_with_simulated_answers_when_the_model_does_not(tmp_path):
    seen = _with_laya_on_aws(tmp_path, "broken")
    assert seen["mode"] == "mock"
    assert (seen["simulated"], seen["real"]) == (200, 503)
