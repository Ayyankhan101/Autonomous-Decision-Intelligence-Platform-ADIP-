"""Route-aware selection and workbench contracts. Uses synthetic fixture graph."""
import copy
import json
from types import SimpleNamespace
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from evidence_workbench.allocation import RouteAllocator, selection
from evidence_workbench.routing import Graph, load_graph
from evidence_workbench.test_release import make_api
from evidence_workbench.release import verify
from evidence_workbench.v4.test_workbench import Response
from evidence_workbench.audit import audit


def graph():
    return Graph([{'id':1,'cls':'primary','pts':[(0,0),(.475,0),(.95,0)],'node_ids':[1,2,3]}], 'fixture','osm_shared_node_ids')


def snapshot():
    return {'state':{'policy_position':'RESPONSE_TIME'},'incidents':{'incidents':[{'incident_id':'i1','incident_type':'accident','zone':'central','validation_status':'valid','lifecycle':'validated','lat':34.008,'lon':71.588,'assigned_resource_ids':[]}]},'decisions':{'decisions':[{'decision_id':'d1','incident_id':'i1','state':'HOLD_FOR_HUMAN','priority':'HIGH','policy_position':'RESPONSE_TIME','recommended_resources':['ambulance'],'assigned_resource_ids':[]}]},'resources':{'resources':[{'resource_id':'a1','type':'ambulance','zone':'central','status':'available','assigned_incident_id':None,'lat':34.008,'lon':71.578},{'resource_id':'a2','type':'ambulance','zone':'central','status':'available','assigned_incident_id':None,'lat':34.008,'lon':71.583}]}}


def test_shorter_route_wins_and_is_read_only():
    s=snapshot();before=copy.deepcopy(s);p=selection(s,'d1',graph());assert p['selected_resource_id']=='a2' and p['baseline_resource_id']=='a1' and p['estimated_savings_minutes']>0 and s==before
    assert p['selection_sha256'] in p['audit_suffix']


def test_tie_by_id():
    s=snapshot();s['resources']['resources'][1]['lon']=71.578;assert selection(s,'d1',graph())['selected_resource_id']=='a1'


@pytest.mark.parametrize('status',['busy','assigned','offline'])
def test_nonavailable_unit_excluded(status):
    s=snapshot();s['resources']['resources'][1]['status']=status;assert selection(s,'d1',graph())['selected_resource_id']=='a1'


def test_incompatible_type_excluded():
    s=snapshot();s['resources']['resources'][1]['type']='fire_truck';assert selection(s,'d1',graph())['selected_resource_id']=='a1'


@pytest.mark.parametrize('fault',['priority','policy','type','rejected','resolved','stale','assigned','duplicate','inconsistent','no_reachable','legacy_graph'])
def test_fail_closed(fault):
    s=snapshot();g=graph();d=s['decisions']['decisions'][0];i=s['incidents']['incidents'][0];r=s['resources']['resources']
    if fault=='priority':d['priority']='LOW'
    elif fault=='policy':s['state']['policy_position']='ECO'
    elif fault=='type':d['recommended_resources']=['ambulance','police_unit']
    elif fault=='rejected':i['validation_status']='hard_rejected'
    elif fault=='resolved':i['lifecycle']='resolved'
    elif fault=='stale':s['decisions']['decisions'].append(dict(d,decision_id='d2'))
    elif fault=='assigned':i['assigned_resource_ids']=['a1']
    elif fault=='duplicate':r.append(copy.deepcopy(r[0]))
    elif fault=='inconsistent':r[1]['assigned_incident_id']='other'
    elif fault=='no_reachable':
        for x in r:x['lon']=71.65
    elif fault=='legacy_graph':g.source_kind='rounded_visual_geometry'
    with pytest.raises(ValueError):selection(s,'d1',g)


class Model:
    def __init__(self,value):self.value=value
    def model_dump(self,mode='json'):return copy.deepcopy(self.value)
    def __getattr__(self,k):return self.value[k]


def fake_engine(s):
    return SimpleNamespace(policy_position=SimpleNamespace(value=s['state']['policy_position']),decision_history=[Model(d) for d in s['decisions']['decisions']],simulation=SimpleNamespace(incidents={i['incident_id']:Model(i) for i in s['incidents']['incidents']},pool=SimpleNamespace(all=lambda:[Model(r) for r in s['resources']['resources']])))


def test_engine_recomputes_not_client_supplied_id():
    s=snapshot();a=RouteAllocator(graph());p=a.preview(s,'d1');engine=fake_engine(s)
    with pytest.raises(ValueError):a(engine,engine.decision_history[0])
    a.expected=p['selection_sha256'];assert a(engine,engine.decision_history[0])==p
    s['resources']['resources'][1]['status']='offline'
    with pytest.raises(ValueError,match='changed'):a(engine,engine.decision_history[0])


def configured(tmp_path,monkeypatch):
    app,s,API=make_api(tmp_path,monkeypatch)
    initial=snapshot();initial['state'].update(decision_count=1,incident_count=1,audit_write_failed=False);initial['audit']={'entries':[]}
    s.client.s=copy.deepcopy(initial);s.snapshot=copy.deepcopy(initial);s.report['snapshot']=copy.deepcopy(initial)
    roads=tmp_path/'evidence_workbench/proof-output/peshawar-road-network.json'
    roads.write_text(json.dumps({'elements':[{'type':'node','id':1,'lat':34.008,'lon':71.578},{'type':'node','id':2,'lat':34.008,'lon':71.583},{'type':'node','id':3,'lat':34.008,'lon':71.588},{'type':'way','id':1,'tags':{'highway':'primary'},'nodes':[1,2,3]}]}))
    s.route_allocator=RouteAllocator(load_graph(roads))
    old=s.client.post
    def post(path,json):
        if 'impact' in path:return old(path,json)
        # Fixture mirrors the engine hook and immutable successor contract, not real JevCity.
        snap=s.client.s;engine=fake_engine(snap);d=snap['decisions']['decisions'][0];i=snap['incidents']['incidents'][0]
        p=s.route_allocator(engine,engine.decision_history[0]);rid=p['selected_resource_id'];s.client.calls+=1
        snap['decisions']['decisions'].append(dict(d,decision_id='d2',state='OVERRIDE_ACTIVE',assigned_resource_ids=[rid],reasons=[p['audit_suffix'].strip()]))
        i.update(lifecycle='resource_assigned',assigned_resource_ids=[rid])
        next(r for r in snap['resources']['resources'] if r['resource_id']==rid).update(status='assigned',assigned_incident_id='i1')
        snap['audit']['entries'].append({'action':'OVERRIDE_APPLIED','decision_id':'d1','actor':json['operator_id'],'reason':json['reason']+p['audit_suffix'],'impact_tier':'HIGH'})
        snap['state']['decision_count']=2
        return Response({'decision_id':'d2'})
    s.client.post=post
    return app,s,API


def test_missing_and_stale_review_no_mutation(tmp_path,monkeypatch):
    app,s,API=configured(tmp_path,monkeypatch);p=s.preview('d1')['allocation']
    with pytest.raises(HTTPException) as e:s.assign('d1','op','r','OTHER',True)
    assert e.value.status_code==409
    s.client.s['resources']['resources'][1]['status']='offline'
    with pytest.raises(HTTPException) as e:s.assign('d1','op','r','OTHER',True,p['selection_sha256'])
    assert e.value.status_code==409 and s.client.calls==0 and s.route_allocator.expected is None


def test_approval_assigns_reviewed_id_and_audits(tmp_path,monkeypatch):
    app,s,API=configured(tmp_path,monkeypatch);p=s.preview('d1')['allocation'];r=s.assign('d1','op','r','OTHER',True,p['selection_sha256'])
    assert all(r['checks'].values()) and s.route_allocator.expected is None and not s.blocked
    assert s.client.s['decisions']['decisions'][-1]['assigned_resource_ids']==['a2']


def test_duplicate_concurrent_route_approval(tmp_path,monkeypatch):
    app,s,API=configured(tmp_path,monkeypatch);p=s.preview('d1')['allocation']
    def run(_):
        try:return s.assign('d1','op','r','OTHER',True,p['selection_sha256'])
        except HTTPException as e:return e.status_code
    with ThreadPoolExecutor(max_workers=2) as ex:results=list(ex.map(run,range(2)))
    assert s.client.calls==1 and 409 in results and sum(isinstance(x,dict) for x in results)==1


def test_release_uses_reviewed_token(tmp_path,monkeypatch):
    app,s,API=configured(tmp_path,monkeypatch)
    with TestClient(app) as c:
        r=verify(API(c),approval={'incident_id':'i1','operator':'op','reason':'simulation only'})
    assert r['passed'],r
    assert r['authorized_playbacks'][0]['resource_id']=='a2'


def test_audit_distinguishes_legacy_and_route_aware(tmp_path,monkeypatch):
    app,s,API=configured(tmp_path,monkeypatch)
    with TestClient(app) as c:
        r=audit(API(c));assert r['passed'],r
        assert r['allocation_mode']=='route_aware_manual_v1'
        assert r['allocation_comparison']['different_recommendations']==1
        assert r['allocation_comparison']['mean_estimated_savings_minutes']>0
        assert r['suggested_motion_test']['predicted_override_unit']=='a2'
    assert s.client.calls==0
