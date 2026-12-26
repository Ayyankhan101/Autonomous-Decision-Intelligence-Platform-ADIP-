"""A slow or large road-service answer cannot stall a decision (platform-5).

The tests talk to a throwaway server on 127.0.0.1 (an ephemeral port): a real socket is the only
way to see a router that sends its answer a byte at a time."""
from __future__ import annotations

import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import httpx
import pytest

from jevcity import routing
from jevcity.routing import RoadTimeEstimator, RouterOverrun, road_get


class _Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    mode = "ok"

    def log_message(self, *args):  # keep the test output quiet
        pass

    def _send(self, chunks, *, headers=(), length=None, gap=0.0, status=200):
        try:
            self.wfile.write(f"HTTP/1.1 {status} X\r\n".encode())
            for line in headers:
                self.wfile.write(line.encode() + b"\r\n")
            if length is not None:
                self.wfile.write(f"Content-Length: {length}\r\n".encode())
            self.wfile.write(b"Content-Type: application/json\r\n\r\n")
            self.wfile.flush()
            for chunk in chunks:
                self.wfile.write(chunk)
                self.wfile.flush()
                if self.server.stopping.wait(gap):
                    return
        except OSError:
            pass  # the client gave up, which is what the tests want

    def do_GET(self):
        self.server.requests.append(self.path)
        mode = self.server.mode
        sources = parse_qs(urlparse(self.path).query).get("sources", ["0"])[0].split(";")
        good = json.dumps({"code": "Ok", "durations": [[100.0]] * len(sources)}).encode()
        if mode == "ok":
            self._send([good], length=len(good))
        elif mode == "drip_body":
            body = b" " * 50 + good
            self._send((body[i:i + 1] for i in range(len(body))), length=len(body), gap=0.2)
        elif mode == "drip_headers":
            try:
                for byte in b"HTTP/1.1 200 OK\r\nX-Pad: " + b"a" * 400:
                    self.wfile.write(bytes([byte]))
                    self.wfile.flush()
                    if self.server.stopping.wait(0.2):
                        return
            except OSError:
                pass
        elif mode == "big_declared":
            self._send([b"x" * 10], length=5_000_000)
        elif mode == "big_streamed":
            self.close_connection = True
            self._send(iter([b" " * 100_000] * 30), gap=0.0)
        elif mode == "error":
            self._send([b"{}"], length=2, status=500)
        elif mode == "garbage":
            self._send([b"[1, 2]"], length=6)
        elif mode == "off_map":
            body = json.dumps({"code": "NoSegment"}).encode()
            self._send([body], length=len(body), status=400)


@pytest.fixture
def server():
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    httpd.daemon_threads = True
    httpd.requests = []
    httpd.stopping = threading.Event()  # ends the drip loops at teardown
    httpd.mode = "ok"
    thread = threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.05},
                              daemon=True)
    thread.start()
    httpd.url = f"http://127.0.0.1:{httpd.server_address[1]}"
    yield httpd
    httpd.stopping.set()
    httpd.shutdown()
    httpd.server_close()


# --- the call itself -----------------------------------------------------------


def test_a_normal_answer_comes_back_whole(server):
    response = road_get(f"{server.url}/table", params={"a": "1"}, deadline_s=2.0)

    assert response.status_code == 200
    assert response.json()["code"] == "Ok"


@pytest.mark.parametrize("mode", ["drip_body", "drip_headers"])
def test_total_time_is_bounded_even_when_every_read_is_in_time(server, mode):
    server.mode = mode
    started = time.monotonic()

    with pytest.raises(RouterOverrun):
        road_get(f"{server.url}/table", params={}, deadline_s=0.6)

    assert time.monotonic() - started < 1.2  # a read of 0.2 s is far inside any per-read limit


@pytest.mark.parametrize("mode", ["big_declared", "big_streamed"])
def test_an_answer_over_the_byte_limit_is_refused(server, mode):
    server.mode = mode

    with pytest.raises(RouterOverrun, match="larger"):
        road_get(f"{server.url}/table", params={}, deadline_s=3.0, max_bytes=1_000_000)


def test_unfinished_calls_are_limited(monkeypatch):
    monkeypatch.setattr(routing, "_SLOTS", threading.BoundedSemaphore(1))
    assert routing._SLOTS.acquire(blocking=False)

    with pytest.raises(RouterOverrun, match="unfinished"):
        road_get("http://127.0.0.1:9/table", params={})


# --- a decision under the engine lock -------------------------------------------


@pytest.fixture
def decision(client, engine, server, monkeypatch):
    """Call the estimator the way a decision does, against the throwaway server."""
    monkeypatch.setenv("JEVCITY_OSRM_URL", server.url)
    monkeypatch.setattr(routing, "TIMEOUT_S", 0.6)
    assert client.post("/api/simulation/start",
                       json={"session_seed": 42, "scenario_seed": 7}).status_code == 200
    response = client.post("/api/simulation/incident",
                           json={"incident_type": "accident", "zone": "north",
                                 "severity": "moderate"})
    incident = engine.simulation.incidents[engine.decisions[
        response.json()["decision_ids"][0]].incident_id]
    units = engine.simulation.pool.available()
    estimator = RoadTimeEstimator(mock=True)
    return lambda: estimator(units, incident), estimator


@pytest.mark.parametrize("mode", ["drip_body", "drip_headers"])
def test_a_dripping_router_cannot_stall_a_decision_and_is_left_alone_afterwards(
    decision, server, mode
):
    call, _ = decision
    server.mode = mode
    asked = len(server.requests)
    started = time.monotonic()

    first = call()
    took = time.monotonic() - started
    second_started = time.monotonic()
    second = call()

    assert took < 1.5
    assert first.seconds == {} and "unavailable" in first.fallback_reason
    assert time.monotonic() - second_started < 0.1  # no second wait
    assert second.seconds == {}
    assert len(server.requests) == asked + 1  # the second decision never asked the router


@pytest.mark.parametrize("mode", ["error", "garbage", "big_declared"])
def test_every_kind_of_failure_arms_the_back_off(decision, server, mode):
    call, estimator = decision
    server.mode = mode

    first = call()

    assert first.seconds == {}
    assert estimator.cooling_down()
    asked = len(server.requests)
    call()
    assert len(server.requests) == asked


def test_a_position_off_the_road_map_is_not_a_failure_of_the_router(decision, server):
    call, estimator = decision
    server.mode = "off_map"

    first = call()

    assert "to a road" in first.fallback_reason
    assert not estimator.cooling_down()
    asked = len(server.requests)
    call()
    assert len(server.requests) == asked + 1


def test_a_good_router_still_ranks_units(decision, server):
    call, estimator = decision
    server.mode = "ok"

    answer = call()

    assert answer.seconds and answer.fallback_reason is None
    assert not estimator.cooling_down()


def test_the_transport_error_class_is_an_httpx_error():
    assert issubclass(RouterOverrun, httpx.TransportError)
