"""RC1-B4: audit preflight failure must latch the simulated session."""
import pytest
from fastapi import HTTPException
from .test_workbench import Response, work


@pytest.mark.parametrize('fault', ['chain', 'write_flag', 'missing_flag', 'transport', 'malformed'])
def test_audit_failure_latches_and_preserves_last_export(tmp_path, fault):
    s = work(tmp_path)
    before = s.path.read_bytes()
    original = s.client.get

    def get(path):
        if 'verify' in path:
            if fault == 'transport':
                raise TimeoutError('fixture audit timeout')
            if fault == 'chain':
                return Response({'ok': False})
            if fault == 'malformed':
                return Response([])
        return original(path)

    if fault == 'write_flag':
        s.client.s['state']['audit_write_failed'] = True
    if fault == 'missing_flag':
        del s.client.s['state']['audit_write_failed']
    s.client.get = get
    with pytest.raises(HTTPException) as exc:
        s.assign('d1', 'op', 'reviewed', 'OTHER', True)
    assert exc.value.status_code == (503 if fault in ('transport', 'malformed') else 409)
    assert s.blocked and s.client.calls == 0
    assert s.evidence()['blocked'] is True
    assert s.path.read_bytes() == before
    s.client.get = original
    s.client.s['state']['audit_write_failed'] = False
    with pytest.raises(HTTPException) as exc:
        s.assign('d1', 'op', 'reviewed', 'OTHER', True)
    assert exc.value.status_code == 409 and s.client.calls == 0


def test_second_audit_preflight_latches(tmp_path):
    s = work(tmp_path)
    old = s.client.post

    def post(path, json):
        result = old(path, json)
        if 'impact' in path:
            s.client.s['state']['audit_write_failed'] = True
        return result

    s.client.post = post
    with pytest.raises(HTTPException) as exc:
        s.assign('d1', 'op', 'reviewed', 'OTHER', True)
    assert exc.value.status_code == 409 and s.blocked and s.client.calls == 0


@pytest.mark.parametrize('action', ['inject', 'sandbox'])
def test_other_write_paths_latch_audit_failure(tmp_path, action):
    s = work(tmp_path)
    old = s.client.get
    s.client.get = lambda path: Response({'ok': False}) if 'verify' in path else old(path)
    with pytest.raises(HTTPException) as exc:
        if action == 'inject':
            s.inject({'incident_type': 'accident'})
        else:
            s.sandbox('second_emergency')
    assert exc.value.status_code == 409 and s.blocked and s.client.calls == 0


def test_initial_proof_requires_true(tmp_path):
    s = work(tmp_path)
    s.report['checks'][0]['passed'] = 1
    with pytest.raises(HTTPException) as exc:
        s.assign('d1', 'op', 'reviewed', 'OTHER', True)
    assert exc.value.status_code == 409 and s.blocked and s.client.calls == 0
