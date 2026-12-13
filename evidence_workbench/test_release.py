"""Transport and release contracts; real JevCity/MLX acceptance runs on target Mac."""
import copy
import json
from contextlib import asynccontextmanager
from pathlib import Path

import pytest
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from evidence_workbench.transport import engine_client
from evidence_workbench.release import verify, doctor, canonical_hash
from evidence_workbench.test_city import app_fixture, record
from evidence_workbench.test_buildings import make_data
from evidence_workbench.v4.test_workbench import work


def test_transport_lifespan_auth_status_and_cleanup():
    events=[]
    @asynccontextmanager
    async def lifespan(app):
        events.append('start')
        try: yield
        finally: events.append('stop')
    app=FastAPI(lifespan=lifespan)
    @app.post('/api/action')
    async def action(request: Request):
        if request.headers.get('authorization') != 'Bearer test': return JSONResponse({'detail':'denied'},401)
        return {'data':await request.json(), 'query':request.query_params.get('q')}
    with engine_client(app, {'Authorization':'Bearer test'}) as c:
        assert events==['start']
        assert c.post('/api/action?q=1',json={'x':1}).json()=={'data':{'x':1},'query':'1'}
        assert c.get('/api/missing').status_code==404
        with pytest.raises(ValueError):c.get('https://example.com/api/action')
    assert events==['start','stop']


def test_transport_exception_closes_lifespan():
    events=[]
    @asynccontextmanager
    async def lifespan(app):
        try: yield
        finally: events.append('stop')
    with pytest.raises(RuntimeError):
        with engine_client(FastAPI(lifespan=lifespan)):
            raise RuntimeError('failure')
    assert events==['stop']


def make_api(tmp_path, monkeypatch):
    from evidence_workbench.v4 import app as module
    app_fixture(tmp_path)
    output=tmp_path/'evidence_workbench/proof-output'
    (output/'peshawar-buildings.json').write_text(json.dumps(make_data(tmp_path)))
    s=work(output)
    initial=record(False);initial['decisions']['decisions'][0]['recommended_resources']=['ambulance'];initial['state'].update(decision_count=1,incident_count=1);initial['audit']={'entries':[]}
    s.client.s=copy.deepcopy(initial);s.snapshot=copy.deepcopy(initial);s.report['snapshot']=copy.deepcopy(initial);s.report['mode']='mock';s.report['revision']='fixture'
    monkeypatch.setattr(module,'ROOT',tmp_path)
    def builder():yield s
    app=module.make_app(port=8218,output=output,builder=builder)
    class API:
        def __init__(self,client):self.client=client
        def call(self,path,body=None,token=None):
            # outer test transport uses local host middleware and real service
            headers={'Host':'127.0.0.1:8218'}
            if body is not None:headers.update({'Origin':'http://127.0.0.1:8218','X-ADIP-Token':token})
            # engine_client is restricted to /api paths, so test via TestClient
            r=self.client.get(path,headers=headers) if body is None else self.client.post(path,json=body,headers=headers)
            return r.status_code,r.json()
    return app,s,API


def test_release_read_only(tmp_path,monkeypatch):
    from fastapi.testclient import TestClient
    app,s,API=make_api(tmp_path,monkeypatch)
    with TestClient(app) as c:
        r=verify(API(c)); assert r['passed'],r
    assert s.client.calls==0 and r['approval'] is None and r['browser_verified'] is False
    assert r['eligible_held_incidents'][0]['incident_id']=='i1'
    assert 'token' not in json.dumps(r)


def test_release_explicit_approval(tmp_path,monkeypatch):
    from fastapi.testclient import TestClient
    app,s,API=make_api(tmp_path,monkeypatch)
    with TestClient(app) as c:
        r=verify(API(c),approval={'incident_id':'i1','operator':'test','reason':'Simulated fixture approval'})
    assert r['passed'],r
    assert s.client.calls==1 and r['authorized_playbacks'][0]['resource_id']=='a1'
    assert r['checks']['Unconfirmed assignment rejected without mutation']


def test_release_wrong_incident_does_not_mutate(tmp_path,monkeypatch):
    from fastapi.testclient import TestClient
    app,s,API=make_api(tmp_path,monkeypatch)
    with TestClient(app) as c:
        r=verify(API(c),approval={'incident_id':'not-found','operator':'test','reason':'fixture'})
    assert not r['passed'] and s.client.calls==0 and r['approval'] is None


def test_doctor_missing_datasets(tmp_path,monkeypatch):
    from evidence_workbench import release
    monkeypatch.setattr(release,'ROOT',tmp_path);monkeypatch.setattr(release,'OUTPUT',tmp_path/'proof-output')
    monkeypatch.setattr(release,'ROAD_PATH',tmp_path/'missing-roads.json');monkeypatch.setattr(release,'BUILDING_PATH',tmp_path/'missing-buildings.json')
    r=doctor(8218);assert not r['passed'] and not r['checks']['Road topology validated'] and not r['checks']['Building geometry validated']


def test_canonical_hash_order():
    assert canonical_hash({'x':1,'y':2})==canonical_hash({'y':2,'x':1})
