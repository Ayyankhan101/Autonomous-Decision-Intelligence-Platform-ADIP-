"""Live mode with the model on AWS Lambda (`remote.py`). No network: `urlopen` is replaced."""
from __future__ import annotations

import io
import json
import urllib.error
from email.message import Message

import pytest
from fastapi.testclient import TestClient

from jevcity.api.app import create_app
from jevcity.decision_engine.laya_adapter import remote as remote_mod
from jevcity.decision_engine.laya_adapter.adapter import LayaAdapter, normalize
from jevcity.schemas import LayaMode, LayaStatus

from test_laya_adapter import _state

SERVED_BY = {"checkpoint": "laya-jevcity-ft-v1", "runtime": "onnxruntime 1.32.0 int8", "device": "aws-lambda-cpu"}
ANSWERS = {
    "priority": {"type": "choice", "choice": "HIGH", "confidence": 0.8,
                 "probabilities": {"LOW": 0.05, "MEDIUM": 0.05, "HIGH": 0.8, "CRITICAL": 0.1}},
    "needs_human_review": {"type": "noul", "noul": 0.2, "confidence": 0.8},
    "recommended_resource_type": {"type": "choice", "choice": "ambulance", "confidence": 1.0, "probabilities": {
        "ambulance": 1.0, "fire_truck": 0.0, "police_unit": 0.0, "flood_response_unit": 0.0,
        "traffic_management_unit": 0.0}},
}


class Aws:
    """Stands for the Lambda service: it keeps the requests, and answers or fails as told."""

    def __init__(self):
        self.requests, self.error, self.function_error = [], None, None
        self.errors = []  # these happen first, one for each request

    def urlopen(self, request, timeout):
        self.requests.append(request)
        if self.errors:
            raise self.errors.pop()
        if self.error:
            raise self.error
        asked = json.loads(request.data).get("questions", {})
        reply = io.BytesIO(json.dumps(
            {"errorType": "MemoryError"} if self.function_error
            else {"served_by": SERVED_BY, "answers": {name: ANSWERS[name] for name in asked}}).encode())
        reply.headers = Message()
        if self.function_error:
            reply.headers["X-Amz-Function-Error"] = self.function_error
        return reply

    def events(self):
        return [json.loads(request.data) for request in self.requests]


@pytest.fixture
def aws(monkeypatch):
    service = Aws()
    monkeypatch.setattr(remote_mod.urllib.request, "urlopen", service.urlopen)
    for name, value in {"FUNCTION": "laya", "REGION": "ap-southeast-2", "KEY_ID": "AKID", "SECRET": "s3cret"}.items():
        monkeypatch.setenv(f"JEVCITY_LAYA_{name}", value)
    remote_mod.remote_laya.cache_clear()
    yield service
    remote_mod.remote_laya.cache_clear()


def test_the_signature_is_the_one_that_aws_documents():
    # The worked example of "Signature Version 4" in the AWS documentation (IAM, ListUsers).
    header = remote_mod.sign(
        "GET", "/", "Action=ListUsers&Version=2010-05-08",
        {"content-type": "application/x-www-form-urlencoded; charset=utf-8",
         "host": "iam.amazonaws.com", "x-amz-date": "20150830T123600Z"},
        b"", region="us-east-1", service="iam", key_id="AKIDEXAMPLE",
        secret="wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
    )
    assert header.endswith("Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7")


def test_a_live_answer_names_the_model_on_aws(aws):
    response = LayaAdapter(mode=LayaMode.LIVE).ask(_state())
    assert response.status is LayaStatus.OK
    assert response.answers["priority"].choice == "HIGH"
    assert (response.checkpoint, response.runtime, response.device) == tuple(SERVED_BY.values())
    # Each question goes to its own copy, because one copy needs three times as long for all of them.
    assert sorted(name for event in aws.events() for name in event["questions"]) == sorted(ANSWERS)
    assert len(aws.requests) == 3
    for request in aws.requests:
        assert request.full_url == (
            "https://lambda.ap-southeast-2.amazonaws.com/2015-03-31/functions/laya/invocations")
        assert "s3cret" not in str(request.header_items()) + request.data.decode()


def test_a_simulated_answer_does_not_name_a_real_device(aws):
    response = LayaAdapter(mode=LayaMode.MOCK).ask(_state())
    assert (response.runtime, response.device) == ("laya-mlx(mock)", "simulated")
    assert aws.requests == []


def test_an_error_of_the_function_fails_closed(aws):
    aws.function_error = "Unhandled"
    response = LayaAdapter(mode=LayaMode.LIVE).ask(_state())
    assert (response.status, response.answers) == (LayaStatus.UNAVAILABLE, {})
    assert response.device == "aws-lambda-cpu"


def test_a_slow_answer_is_not_asked_for_again(aws):
    # The function still works on the first request, so a second one would start another, cold copy.
    aws.error = TimeoutError()
    assert LayaAdapter(mode=LayaMode.LIVE).ask(_state()).status is LayaStatus.TIMEOUT
    assert len(aws.requests) == 3  # one for each question


def test_a_lost_connection_is_tried_once_more(aws):
    aws.errors = [urllib.error.URLError("no route")]
    assert LayaAdapter(mode=LayaMode.LIVE).ask(_state()).status is LayaStatus.OK
    assert len(aws.requests) == 4  # three questions, one of them twice


def test_a_question_that_waited_too_long_is_not_sent(aws, monkeypatch):
    # Its case went to a person already. Sending it later would only keep the next question waiting.
    monkeypatch.setattr(remote_mod, "REMOTE_TIMEOUT_S", 0.05)
    laya = remote_mod.remote_laya()
    with laya._turn, pytest.raises(TimeoutError):  # a cold start is running
        laya.predict("state", ANSWERS)
    assert aws.requests == []
    assert laya.predict("state", ANSWERS)["answers"] == ANSWERS


def test_a_policy_switch_does_not_ask_about_every_open_case(aws):
    # Each answer takes seconds, and the whole server waits for the switch.
    client = TestClient(create_app())
    assert client.post("/api/simulation/laya-mode", json={"mode": "live"}).status_code == 200
    for place in ((34.0, 71.5), (34.04, 71.57)):
        assert client.post("/api/simulation/incident", json={
            "incident_type": "fire", "zone": "north", "severity": "severe",
            "lat": place[0], "lon": place[1]}).status_code == 200
    asked = len(aws.requests)
    refused = client.post("/api/policy/position", json={"position": "ECO", "reoptimise_active": True})
    assert refused.status_code == 409 and "Simulated answers" in refused.json()["detail"]
    assert client.get("/api/state").json()["policy_position"] == "RESPONSE_TIME"
    switched = client.post("/api/policy/position", json={"position": "ECO"})
    assert switched.status_code == 200 and switched.json()["position"] == "ECO"
    assert len(aws.requests) == asked
    assert client.post("/api/simulation/laya-mode", json={"mode": "mock"}).status_code == 200
    redone = client.post("/api/policy/position", json={"position": "EQUITY", "reoptimise_active": True})
    assert redone.status_code == 200 and redone.json()["reoptimised"] == 2


def test_a_half_made_setting_stops_the_start(aws, monkeypatch):
    monkeypatch.delenv("JEVCITY_LAYA_SECRET")
    with pytest.raises(KeyError):
        LayaAdapter()


def test_the_switch_starts_the_model_first(aws):
    client = TestClient(create_app())
    assert client.get("/api/state").json()["laya_live_on"] == "aws"
    reply = client.post("/api/simulation/laya-mode", json={"mode": "live"})
    assert reply.json() == {"previous_mode": "mock", "mode": "live"}
    assert aws.events() == [{"warm": 1.0}] * 3  # as many copies as there are questions


def test_the_switch_changes_nothing_when_the_model_does_not_start(aws):
    client = TestClient(create_app())
    aws.error = urllib.error.URLError("no route")
    reply = client.post("/api/simulation/laya-mode", json={"mode": "live"})
    assert reply.status_code == 503 and "nothing was changed" in reply.json()["detail"]
    assert client.get("/api/state").json()["laya_mode"] == "mock"
    assert client.post("/api/simulation/laya-mode", json={"mode": "cache"}).status_code == 200


def test_without_the_setting_live_mode_stays_on_this_computer():
    remote_mod.remote_laya.cache_clear()
    assert remote_mod.remote_laya() is None
    assert TestClient(create_app()).get("/api/state").json()["laya_live_on"] == "this computer"


def test_a_policy_switch_asks_the_model_on_this_computer_again(monkeypatch):
    # An old answer would let a case give up its unit, although the model now holds the case.
    remote_mod.remote_laya.cache_clear()
    client = TestClient(create_app())
    assert client.post("/api/simulation/incident", json={
        "incident_type": "fire", "zone": "north", "severity": "severe"}).status_code == 200
    before = client.get("/api/incidents").json()["incidents"][0]["assigned_resource_ids"]
    assert before
    monkeypatch.setattr(LayaAdapter, "_live_ask", lambda self, request, state, state_hash, questions_hash: normalize(
        request, {**self._mock_answers(state), "needs_human_review": {"noul": 0.95, "answer_confidence": 0.95}},
        state_hash=state_hash, questions_hash=questions_hash, latency_ms=1.0, **self.served_by))
    assert client.post("/api/simulation/laya-mode", json={"mode": "live"}).status_code == 200
    assert client.post("/api/policy/position", json={"position": "ECO", "reoptimise_active": True}).status_code == 200
    assert client.get("/api/incidents").json()["incidents"][0]["assigned_resource_ids"] == before
    assert client.get("/api/decisions").json()["decisions"][-1]["state"] == "HOLD_FOR_HUMAN"
