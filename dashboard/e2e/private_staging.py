from __future__ import annotations

import argparse
import base64
import fcntl
import http.client
import json
import os
import re
import secrets
import socket
import sqlite3
import subprocess
import sys
import time
from contextlib import closing, contextmanager
from pathlib import Path
from string import Template
from tempfile import mkdtemp


def prepare(root: Path) -> dict[str, str]:
    credentials_file = root / "browser-auth.json"
    token_file = root / "backend-token"
    if not credentials_file.exists():
        credentials_file.write_text(json.dumps({
            "username": "civic-review", "password": secrets.token_urlsafe(32),
        }) + "\n")
    if not token_file.exists():
        token_file.write_text(secrets.token_urlsafe(48) + "\n")
    credentials = json.loads(credentials_file.read_text())
    if credentials["username"] != "civic-review" or not re.fullmatch(
        r"[A-Za-z0-9_-]{43}", credentials["password"],
    ):
        raise ValueError("Invalid generated browser credentials")
    subprocess.run(
        ["htpasswd", "-cmi", str(root / "users.htpasswd"), credentials["username"]],
        input=credentials["password"] + "\n", text=True, check=True, capture_output=True,
    )
    return credentials


def proxy_config(root: Path, port: int) -> Path:
    token = (root / "backend-token").read_text().strip()
    if not re.fullmatch(r"[\w-]{64}", token, re.ASCII):
        raise ValueError("Invalid generated backend token")
    config = root / "nginx.conf"
    template = Path(__file__).with_suffix(".nginx.conf").read_text()
    config.write_text(Template(template).substitute(root=root, port=port, token=token))
    return config


@contextmanager
def managed(args: list[str], log_path: Path, *, env: dict[str, str] | None = None):
    with log_path.open("a") as log:
        process = subprocess.Popen(args, env=env, stdout=log, stderr=subprocess.STDOUT)
        try:
            yield process
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
            process.wait()


def request(port: int, path: str, authorization: str | None = None, method: str = "GET"):
    headers = {"Authorization": authorization} if authorization is not None else {}
    with closing(http.client.HTTPConnection("127.0.0.1", port, timeout=2)) as conn:
        conn.request(method, path, headers=headers)
        response = conn.getresponse()
        return response.status, response.read()


def wait_for(port: int, path: str, expected: int, process, auth: str | None = None) -> None:
    for _ in range(75):
        if process.poll() is not None:
            break
        try:
            if request(port, path, auth)[0] == expected:
                return
        except OSError:
            pass
        time.sleep(0.2)
    raise RuntimeError(f"Staging process did not return HTTP {expected} for {path}")


@contextmanager
def backend(root: Path, database: Path, log: Path, port: int, auth: str, *, live_feeds: bool = False):
    sock = root / "api.sock"
    sock.unlink(missing_ok=True)
    env = os.environ | {
        "JEVCITY_TEST_AUDIT_PATH": str(database),
        "JEVCITY_TEST_PILOT_SOCKET": str(sock),
        "JEVCITY_TEST_PILOT_TOKEN_FILE": str(root / "backend-token"),
        "JEVCITY_TEST_OSRM_PORT": "",
        "JEVCITY_STAGING_LIVE_FEEDS": "1" if live_feeds else "0",
    }
    try:
        with managed([sys.executable, "-m", "dashboard.e2e.pilot_server"], log, env=env) as process:
            wait_for(port, "/api/state", 200, process, auth)
            sock.chmod(0o600)
            yield process
    finally:
        sock.unlink(missing_ok=True)


def direct_status(path: Path) -> int:
    with closing(http.client.HTTPConnection("localhost", timeout=2)) as conn:
        conn.sock = socket.socket(socket.AF_UNIX)
        conn.sock.settimeout(2)
        conn.sock.connect(str(path))
        conn.request("GET", "/api/state")
        return conn.getresponse().status


def snapshot(port: int, auth: str) -> dict:
    state = {}
    for path in ("/api/dashboard", "/api/audit/verify"):
        status, body = request(port, path, auth)
        assert status == 200, (path, status)
        state[path] = json.loads(body)
    return state


def copy_sqlite(source: Path, target: Path) -> None:
    if target.exists():
        raise FileExistsError(target)
    with closing(sqlite3.connect(f"{source.as_uri()}?mode=ro", uri=True)) as original:
        with closing(sqlite3.connect(target)) as duplicate:
            original.backup(duplicate)
            assert duplicate.execute("PRAGMA integrity_check").fetchall() == [("ok",)]


def verify(root: Path, port: int, credentials: dict[str, str], database: Path, auth: str) -> None:
    evidence = Path(mkdtemp(prefix="recovery-", dir=root))
    backup_db = evidence / "backup.db"
    restore_db = evidence / "restore.db"
    screens = evidence / "browser"
    with backend(root, database, evidence / "original.log", port, auth) as original:
        for path in ("/dashboard", "/api/dashboard", "/docs"):
            assert request(port, path)[0] == 401
        bad = base64.b64encode(f"{credentials['username']}:wrong".encode()).decode()
        assert request(port, "/api/dashboard", f"Basic {bad}")[0] == 401
        assert request(port, "/api/dashboard", "Bearer spoofed")[0] == 401
        assert direct_status(root / "api.sock") == 401
        assert request(port, "/api/simulation/start", auth, "POST")[0] == 403
        before = snapshot(port, auth)
        dashboard = before["/api/dashboard"]
        verification = before["/api/audit/verify"]
        assert len(dashboard["incidents"]["incidents"]) == 2
        assert len(dashboard["decisions"]["decisions"]) == 2
        assert verification["ok"] and verification["entry_count"] > 0
        copy_sqlite(database, backup_db)
        original.kill()
        original.wait(timeout=5)
    assert request(port, "/api/dashboard")[0] == 401
    assert request(port, "/api/dashboard", auth)[0] == 502
    with backend(root, database, evidence / "restart.log", port, auth) as restarted:
        assert restarted.pid != original.pid
        assert snapshot(port, auth) == before
    copy_sqlite(backup_db, restore_db)
    with backend(root, restore_db, evidence / "restore.log", port, auth):
        assert snapshot(port, auth) == before
        assert request(port, "/api/simulation/start", auth, "POST")[0] == 403
        subprocess.run(
            ["npm", "--prefix", "dashboard/e2e", "run", "pilot"], check=True,
            env=os.environ | {
                "BASE": f"http://127.0.0.1:{port}",
                "OUT": str(screens),
                "PILOT_HTTP_CREDENTIALS_FILE": str(root / "browser-auth.json"),
                "PILOT_EXPECT_ROAD_ROUTE": "0",
            },
        )
    (evidence / "result.json").write_text(json.dumps({
        "authentication": "passed",
        "operator_writes_blocked": True,
        "restart_snapshot_matches": True,
        "backup_restore_snapshot_matches": True,
        "sqlite_integrity": "ok",
        "incidents": len(dashboard["incidents"]["incidents"]),
        "decisions": len(dashboard["decisions"]["decisions"]),
        "audit_entries": verification["entry_count"],
        "last_audit_hash": dashboard["audit"]["entries"][0]["entry_hash"],
        "browser_widths": [390, 768, 1440],
    }, indent=2) + "\n")
    print(f"PASS authenticated restart and online backup restore. Evidence: {evidence}", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--state-dir", required=True, type=Path)
    parser.add_argument("--port", type=int, default=18358)
    parser.add_argument("--serve", action="store_true")
    parser.add_argument("--live-feeds", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    root = args.state_dir.resolve()
    if not re.fullmatch(r"/[\w./-]+", str(root), re.ASCII) or len(str(root / "api.sock")) >= 100:
        parser.error("Use a short absolute directory with no spaces")
    if not 1024 <= args.port <= 65535:
        parser.error("Use an unprivileged port")
    if args.live_feeds and not args.serve:
        parser.error("Live feeds require --serve; run the probe against that instance")
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    metadata = root.stat()
    if metadata.st_uid != os.getuid() or metadata.st_mode & 0o077:
        parser.error("Staging directory must be private to its owner")
    with (root / "staging.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        profile = "live" if args.live_feeds else "fixture"
        profile_path = root / "profile"
        if profile_path.exists() and profile_path.read_text().strip() != profile:
            parser.error("Use separate state directories for live and fixture staging")
        if args.live_feeds and not profile_path.exists() and (root / "audit.db").exists():
            parser.error("Use a new state directory for live staging")
        profile_path.write_text(profile + "\n")
        credentials = prepare(root)
        encoded = base64.b64encode(f"{credentials['username']}:{credentials['password']}".encode()).decode()
        auth = f"Basic {encoded}"
        config = proxy_config(root, args.port)
        database = root / "audit.db"
        with managed(["nginx", "-p", str(root), "-c", str(config), "-g", "daemon off;"], root / "nginx.log") as proxy:
            wait_for(args.port, "/dashboard", 401, proxy)
            if args.serve:
                with backend(root, database, root / "serve.log", args.port, auth, live_feeds=args.live_feeds) as process:
                    print(f"Private Civic staging: http://127.0.0.1:{args.port}/dashboard?mode=pilot", flush=True)
                    while proxy.poll() is None and process.poll() is None:
                        time.sleep(0.5)
            else:
                verify(root, args.port, credentials, database, auth)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
