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


@pytest.mark.parametrize('origin', ['http://localhost:8212', 'http://127.0.0.1:8213'])
def test_write_requires_exact_origin(api, origin):
    client, service, headers = api
    response = client.post('/approve', json=approval(True),
                           headers={**headers, 'Origin': origin})
    assert response.status_code == 403
    assert response.headers['cache-control'] == 'no-store'
    assert response.headers['x-content-type-options'] == 'nosniff'
    assert 'frame-ancestors' in response.headers['content-security-policy']
    assert service.client.calls == 0


@pytest.mark.parametrize('name', ['Host', 'Origin', 'X-ADIP-Token'])
def test_duplicate_security_headers_rejected(api, name):
    client, service, headers = api
    fields = {'Host': '127.0.0.1:8212', **headers}
    repeated = list(fields.items()) + [(name, fields[name])]
    response = client.post('/approve', json=approval(True), headers=repeated)
    assert response.status_code == 403
    assert service.client.calls == 0


def test_matching_localhost_origin_is_supported(api):
    client, service, headers = api
    response = client.post('/approve', json=approval(True), headers={
        **headers, 'Host': 'localhost:8212', 'Origin': 'http://localhost:8212'})
    assert response.status_code == 200
    assert service.client.calls == 1


def test_session_restart_invalidates_old_token(tmp_path):
    def builder():
        yield work(tmp_path)

    app = make_app(port=8212, output=tmp_path, builder=builder)
    with TestClient(app, base_url='http://127.0.0.1:8212') as client:
        old = client.get('/state').json()['token']
    with TestClient(app, base_url='http://127.0.0.1:8212') as client:
        new = client.get('/state').json()['token']
        assert old != new
        headers = {'Origin': 'http://127.0.0.1:8212', 'X-ADIP-Token': old}
        assert client.post('/approve', json=approval(True), headers=headers).status_code == 403
        assert app.state.service.client.calls == 0
        headers['X-ADIP-Token'] = new
        assert client.post('/approve', json=approval(True), headers=headers).status_code == 200
        assert app.state.service.client.calls == 1
