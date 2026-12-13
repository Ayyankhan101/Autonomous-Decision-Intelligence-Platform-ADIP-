"""RC1-B3: detached evidence and serialized approval preflight."""
import copy
import json
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi import HTTPException
from .test_workbench import Response, work


def test_evidence_is_detached(tmp_path):
    s = work(tmp_path)
    exported = s.evidence()
    exported['initial_proof']['checks'][0]['passed'] = False
    exported['snapshot']['state']['decision_count'] = 999
    exported['reviews'].append({'fake': True})
    exported['experiments'].append({'fake': True})
    assert s.evidence()['initial_proof']['checks'][0]['passed'] is True
    assert s.snapshot['state']['decision_count'] == 1
    assert not s.reviews and not s.experiments


def test_delayed_serialization_after_concurrent_approval(tmp_path):
    s = work(tmp_path)
    captured, committed = threading.Event(), threading.Event()

    def reader():
        value = s.evidence()
        captured.set()
        assert committed.wait(5)
        return json.loads(json.dumps(value))

    with ThreadPoolExecutor(max_workers=2) as pool:
        future = pool.submit(reader)
        try:
            assert captured.wait(5)
            result = s.assign('d1', 'op', 'reviewed', 'OTHER', True)
            assert all(result['checks'].values())
        finally:
            committed.set()
        old = future.result(timeout=5)
    assert old['snapshot']['state']['decision_count'] == 1
    assert old['reviews'] == []
    new = s.evidence()
    assert new['snapshot']['state']['decision_count'] == 2
    assert len(new['reviews']) == 1


def test_assignment_result_does_not_alias_stored_review(tmp_path):
    s = work(tmp_path)
    result = s.assign('d1', 'op', 'reviewed', 'OTHER', True)
    before = copy.deepcopy(s.reviews)
    result['checks'].clear()
    result['preview']['decision']['state'] = 'changed'
    assert s.reviews == before


def test_sandbox_result_does_not_alias_stored_experiment(tmp_path):
    s = work(tmp_path)
    s.client.post = lambda path, json: Response({'dry_run': True, 'audit_written': False, 'live_state_mutated': False})
    result = s.sandbox('second_emergency')
    result['checks'].clear()
    assert all(s.experiments[0]['checks'].values()) and s.experiments[0]['checks']


def test_sandbox_detects_raw_input_change(tmp_path):
    s = work(tmp_path)

    def post(path, json):
        s.report['raw_events'].append({'event_id': 'unexpected'})
        return Response({'dry_run': True, 'audit_written': False, 'live_state_mutated': False})

    s.client.post = post
    assert not s.sandbox('second_emergency')['checks']['Raw inputs unchanged']
    assert s.blocked


@pytest.mark.parametrize('change', ['incident', 'decision', 'fleet', 'policy'])
def test_changed_inventory_during_preflight_rejected(tmp_path, change):
    s = work(tmp_path)
    old = s.client.post

    def post(path, json):
        result = old(path, json)
        if 'impact' in path:
            if change == 'incident':
                s.client.s['incidents']['incidents'][0]['zone'] = 'east'
            elif change == 'decision':
                s.client.s['decisions']['decisions'][0]['priority'] = 'CRITICAL'
            elif change == 'fleet':
                s.client.s['resources']['resources'][0]['zone'] = 'east'
            else:
                s.client.s['state']['policy_position'] = 'ECO'
        return result

    s.client.post = post
    with pytest.raises(HTTPException) as exc:
        s.assign('d1', 'op', 'reviewed', 'OTHER', True)
    assert exc.value.status_code == 409
    assert 'inventory changed' in exc.value.detail
    assert s.client.calls == 0 and not s.reviews


@pytest.mark.parametrize('ok', ['true', 1])
def test_audit_result_must_be_boolean_true(tmp_path, ok):
    s = work(tmp_path)
    old = s.client.get
    s.client.get = lambda path: Response({'ok': ok}) if 'verify' in path else old(path)
    with pytest.raises(HTTPException) as exc:
        s.assign('d1', 'op', 'reviewed', 'OTHER', True)
    assert exc.value.status_code == 409 and s.client.calls == 0
