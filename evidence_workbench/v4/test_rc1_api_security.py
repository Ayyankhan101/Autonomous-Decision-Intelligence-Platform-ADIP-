"""RC1-B1 API boundaries; fake engine, no external dispatch."""
import json

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from .app import make_app
from .test_workbench import work


@pytest.fixture
def api(tmp_path):
    service = work(tmp_path)

    def builder():
        yield service

    with TestClient(make_app(port=8212, output=tmp_path, builder=builder),
                    base_url='http://127.0.0.1:8212') as client:
        headers = {'Origin': 'http://127.0.0.1:8212',
                   'X-ADIP-Token': client.get('/state').json()['token']}
        yield client, service, headers


def approval(confirmed):
    return {'decision_id': 'd1', 'operator': 'op', 'reason': 'reviewed',
            'context': 'OTHER', 'confirmed': confirmed}


@pytest.mark.parametrize('value', ['true', 'yes', 1, 1.0, None, False])
def test_confirmation_requires_json_true(api, value):
    client, service, headers = api
    assert client.post('/approve', json=approval(value), headers=headers).status_code == 422
    assert service.client.calls == 0


def test_explicit_true_still_authorizes(api):
    client, service, headers = api
    response = client.post('/approve', json=approval(True), headers=headers)
    assert response.status_code == 200
    assert all(response.json()['checks'].values())
    assert service.client.calls == 1


def test_direct_service_rejects_truthy_non_boolean(tmp_path):
    service = work(tmp_path)
    with pytest.raises(HTTPException) as exc:
        service.assign('d1', 'op', 'reviewed', 'OTHER', 1)
    assert exc.value.status_code == 422
    assert service.client.calls == 0


@pytest.mark.parametrize('value', [b'\xff', b'wrong-token', b''])
def test_invalid_token_is_forbidden(api, value):
    client, service, _ = api
    response = client.post('/approve', json=approval(True), headers=[
        (b'origin', b'http://127.0.0.1:8212'), (b'x-adip-token', value)])
    assert response.status_code == 403
    assert service.client.calls == 0


@pytest.mark.parametrize('invalid', [b'{broken', b'\xff', b'[]', b'null',
                                   b'{"x":NaN}', b'{"x":1e999}', b'{"x":"\\ud800"}'])
def test_bad_report_isolated_from_valid_reports(api, tmp_path, invalid):
    client, service, _ = api
    good = tmp_path / 'benchmark-v4.json'
    bad = tmp_path / 'benchmark-v5.json'
    report = {'scope': 'fixture', 'metrics': [1, 2]}
    good.write_text(json.dumps(report))
    bad.write_bytes(invalid)
    response = client.get('/research')
    assert response.status_code == 200
    assert response.json()['benchmark-v4.json'] == report
    assert response.json()['benchmark-v5.json'] is None
    assert response.json()['benchmark-v3.json'] is None
    assert bad.read_bytes() == invalid
    assert service.client.calls == 0
