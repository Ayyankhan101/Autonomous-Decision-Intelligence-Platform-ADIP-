"""The entry point of the public demo (`deploy/vercel/server.py`), run the way Vercel runs it: one
process that imports `server`. The demo databases are not in the repository (`deploy.sh` copies
them next to the file), so the test stages two empty ones in a temporary folder.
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

SCRIPT = """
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


def test_a_hosted_session_lasts_two_hours(tmp_path):
    from jevcity.api.access import hash_password

    site = tmp_path / "site"
    (site / "demo").mkdir(parents=True)
    shutil.copyfile(ROOT / "deploy" / "vercel" / "server.py", site / "server.py")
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
        "PYTHONPATH": str(ROOT), "PYTHONDONTWRITEBYTECODE": "1",
        "TMPDIR": str(tmp_path),  # the copy of the demo makes its working folder here
        "JEVCITY_DEMO_ACCESS": json.dumps(access),
    }
    done = subprocess.run(
        [sys.executable, "-c", SCRIPT, str(site), PASSWORD],
        cwd=site, env=env, capture_output=True, text=True, timeout=120,
    )
    assert done.returncode == 0, done.stderr[-2000:]
    result = json.loads(done.stdout.strip().splitlines()[-1])
    assert result["status"] == 200
    assert "Max-Age=7200" in result["set_cookie"]
    assert 7000 < result["expires_in"] <= 7200  # the signed expiry agrees with the cookie
