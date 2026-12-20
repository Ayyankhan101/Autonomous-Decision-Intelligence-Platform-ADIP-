import copy
import json
import threading
from pathlib import Path
from types import SimpleNamespace
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from evidence_workbench.routing import Graph
from evidence_workbench.city import geometry, scene, mount_city


def record(assigned=False):
    return {'state':{},'incidents':{'incidents':[{'incident_id':'i1','incident_type':'accident','zone':'central','validation_status':'valid','lifecycle':'resource_assigned' if assigned else 'detected','lat':34.008,'lon':71.588,'assigned_resource_ids':['a1'] if assigned else []}]},'resources':{'resources':[{'resource_id':'a1','type':'ambulance','zone':'central','status':'assigned' if assigned else 'available','assigned_incident_id':'i1' if assigned else None,'lat':34.008,'lon':71.578}]},'decisions':{'decisions':[{'incident_id':'i1','decision_id':'d1','state':'OVERRIDE_ACTIVE' if assigned else 'HOLD_FOR_HUMAN','priority':'HIGH','assigned_resource_ids':['a1'] if assigned else []}]}}


def graph():
    return Graph([{'id':1,'cls':'primary','pts':[(0,0),(.95,0)],'node_ids':[10,11]}], 'fixture', 'osm_shared_node_ids')


def test_geometry():
    g=graph(); m=geometry(g); assert m['segments']==[0,0,.95,0] and m['graph_source']=='osm_shared_node_ids'


def test_proposal_only_and_no_mutation():
    s=record(); before=copy.deepcopy(s); p=scene(s,graph(),'i1'); assert p['preview']['resource_id']=='a1' and p['playbacks']==[] and s==before


def test_authorized_route():
    s=record(True); before=copy.deepcopy(s); p=scene(s,graph(),'i1'); assert p['preview'] is None and p['playbacks'][0]['decision_id']=='d1' and p['playbacks'][0]['route']['status']=='ok' and s==before


@pytest.mark.parametrize('fault',['decision','incident','blocked','audit','resolved','invalid','fleet'])
def test_no_motion_on_invalid_authorization(fault):
    s=record(True); i=s['incidents']['incidents'][0]; d=s['decisions']['decisions'][0]; r=s['resources']['resources'][0]
    if fault=='decision':d['state']='HOLD_FOR_HUMAN'
    if fault=='incident':i['assigned_resource_ids']=[]
    if fault=='audit':s['state']['audit_write_failed']=True
    if fault=='resolved':i['lifecycle']='resolved'
    if fault=='invalid':i['validation_status']='invalid'
    if fault=='fleet':r['assigned_incident_id']='other'
    assert scene(s,graph(),'i1',blocked=fault=='blocked')['playbacks']==[]


def test_overview_has_no_playback():
    assert scene(record(True),graph())['playbacks']==[]


def test_disconnected_assignment_no_animation():
    g=Graph([{'id':1,'cls':'primary','pts':[(0,0),(.1,0)]},{'id':2,'cls':'primary','pts':[(.95,0),(1,0)]}]); assert scene(record(True),g,'i1')['playbacks']==[]


def app_fixture(tmp_path):
    data={'elements':[{'type':'node','id':1,'lat':34.008,'lon':71.578},{'type':'node','id':2,'lat':34.008,'lon':71.588},{'type':'way','id':1,'tags':{'highway':'primary'},'nodes':[1,2]}]}
    p=tmp_path/'evidence_workbench/proof-output/peshawar-road-network.json';p.parent.mkdir(parents=True);p.write_text(json.dumps(data));a=FastAPI();s=record(True);a.state.service=SimpleNamespace(lock=threading.RLock(),blocked=False,current=lambda:s);mount_city(a,tmp_path,Path(__file__).parent/'v4');return a,s


def test_routes_and_snapshot(tmp_path):
    a,s=app_fixture(tmp_path); before=copy.deepcopy(s);c=TestClient(a);g=c.get('/city/geometry').json();p=c.get('/city/scene?incident_id=i1').json();assert p['graph_sha256']==g['graph_sha256'] and p['playbacks'] and s==before
    for path in ('/city','/city.js','/city.css'):assert c.get(path).status_code==200
    assert c.get('/city/scene?incident_id=unknown').status_code==404
    assert c.get('/city/scene?incident_id=i1&congestion=9').status_code==422
    assert c.post('/city/scene').status_code==405


def test_missing_topology_fails_closed(tmp_path):
    a=FastAPI();mount_city(a,tmp_path,Path(__file__).parent/'v4');assert TestClient(a).get('/city/geometry').status_code==503


def test_existing_app_local_host_guard(tmp_path, monkeypatch):
    from evidence_workbench.v4 import app as module
    fixture, s=app_fixture(tmp_path)
    monkeypatch.setattr(module,'ROOT',tmp_path)
    def builder():
        yield fixture.state.service
    with TestClient(module.make_app(port=8215,builder=builder),base_url='http://127.0.0.1:8215') as c:
        assert c.get('/city').status_code==200
        r=c.get('/city/scene?incident_id=i1');assert r.status_code==200 and r.json()['playbacks']
        assert "script-src 'self'" in r.headers['Content-Security-Policy']
        assert c.get('/city/geometry',headers={'Host':'evil.example'}).status_code==403
