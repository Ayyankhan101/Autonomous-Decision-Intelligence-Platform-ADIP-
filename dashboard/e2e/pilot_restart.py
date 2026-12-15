from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory, mkdtemp
from urllib.error import URLError
from urllib.request import urlopen


def read_json(base: str, path: str):
    with urlopen(f"{base}{path}", timeout=2) as response:
        return json.load(response)


@contextmanager
def pilot(env: dict[str, str], base: str, log_path: Path):
    with log_path.open("w") as log:
        process = subprocess.Popen(
            [sys.executable, "-m", "dashboard.e2e.pilot_server"],
            env=env, stdout=log, stderr=subprocess.STDOUT,
        )
        try:
            for _ in range(60):
                if process.poll() is not None:
                    break
                try:
                    read_json(base, "/api/state")
                except (OSError, URLError):
                    time.sleep(0.2)
                else:
                    yield process
                    return
            raise RuntimeError(f"Pilot failed to start. See {log_path}")
        finally:
            if process.poll() is None:
                process.kill()
            process.wait()


def run() -> None:
    configured_output = os.environ.get("OUT")
    output = Path(configured_output or mkdtemp(prefix="jevcity-recovery-"))
    output.mkdir(parents=True, exist_ok=True)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    with TemporaryDirectory(prefix="jevcity-recovery-db-") as database:
        env = os.environ | {
            "JEVCITY_TEST_AUDIT_PATH": str(Path(database) / "audit.db"),
            "JEVCITY_TEST_PILOT_PORT": str(port),
            "BASE": base,
        }
        with pilot(env, base, output / "before-restart.log") as original:
            before = read_json(base, "/api/dashboard")
            verify = read_json(base, "/api/audit/verify")
            assert len(before["incidents"]["incidents"]) == 2
            assert len(before["decisions"]["decisions"]) == 2
            assert verify["ok"] and verify["entry_count"] > 0
            original.kill()
            original.wait()
        with pilot(env, base, output / "after-restart.log") as restarted:
            assert restarted.pid != original.pid
            assert read_json(base, "/api/dashboard") == before
            assert read_json(base, "/api/audit/verify") == verify
            print(f"PASS process restart · 2 incidents, 2 decisions, {verify['entry_count']} audit entries", flush=True)
            for suite in ("pilot", "civic"):
                subprocess.run(
                    ["npm", "--prefix", "dashboard/e2e", "run", suite],
                    env=env | {"OUT": str(output / suite)}, check=True,
                )
    print(f"Recovery evidence: {output}")


if __name__ == "__main__":
    run()
