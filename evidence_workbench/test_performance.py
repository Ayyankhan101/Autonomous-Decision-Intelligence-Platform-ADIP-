"""Benchmark contract tests; fixture data, not performance claims."""
import copy
from contextlib import contextmanager
from types import SimpleNamespace
import pytest
from fastapi import HTTPException
from evidence_workbench import performance as p
from evidence_workbench.routing import Graph, point
from evidence_workbench.geography import CENTROIDS
from evidence_workbench.test_allocation import configured


def test_percentiles_nearest_rank():
    assert p.latency(list(range(1,101))) == {'n':100,'median_ms':50.5,'p95_ms':95,'p99_ms':99,'max_ms':100}
    assert p.latency([])['p99_ms'] is None
    assert p.latency([3])['p95_ms']==3


def test_route_conditions():
    nodes=[point({'zone':z})[0] for z in CENTROIDS]
    # Connect all five nodes directly with two independent ways per pair.
    ways=[]
    for i,a in enumerate(nodes):
        for j,b in enumerate(nodes):
            if i<j:
                for k in (0,1):ways.append({'id':len(ways)+1,'cls':'primary' if k==0 else 'secondary','pts':[a,b],'node_ids':[i,j]})
    g=Graph(ways,'fixture','osm_shared_node_ids');r=p.route_experiment(g,20,42)
    assert r['status']=='passed' and all(r['checks'].values())
    assert r['latency']['closure']['n']==20 and all(x['closed_way_ids'] for x in r['rows'])


def test_route_disconnection_is_not_normal_success():
    a=point({'zone':'north'})[0];b=point({'zone':'south'})[0]
    g=Graph([{'id':1,'cls':'primary','pts':[a,b]}]);r=p.route_experiment(g,20,42)
    assert r['status']=='failed' and not r['checks']['normal_routes_reachable']


@pytest.mark.parametrize('n',[2,5,10,20])
def test_duplicate_race_with_service_fixture(tmp_path,monkeypatch,n):
    _,s,_=configured(tmp_path,monkeypatch);proposal=s.preview('d1')['allocation'];r=p.race(s,[proposal]*n)
    assert r['requests']==n and r['successes']==1 and r['conflicts']==n-1 and s.client.calls==1
    assert r['latency']['n']==n and not s.blocked


def test_comparison_fixture(tmp_path,monkeypatch):
    _,s,_=configured(tmp_path,monkeypatch);before=s.current();r=p.compare(s)
    assert r['comparable']==1 and r['different']==1 and r['mean_estimated_savings_minutes']>0 and s.current()==before


def test_bounded_values():
    assert p.bounded_list('2,5,10,20',2,20,4)==[2,5,10,20]
    for x in ['2,2','1','21','2,3,4,5,6']:
        with pytest.raises(Exception):p.bounded_list(x,2,20,4)


def test_scale_contract(monkeypatch):
    # The fake client exercises benchmark accounting only, not real engine timing.
    state={'state':{'incident_count':0,'decision_count':0,'audit_write_failed':False},'incidents':{'incidents':[]},'decisions':{'decisions':[]},'resources':{'resources':[]},'audit':{'entries':[]}}
    def read(c,path,body=None):
        if path=='/api/dashboard?audit_limit=1000':return copy.deepcopy(state)
        if path=='/api/audit/verify':return {'ok':True,'entry_count':len(state['audit']['entries'])}
        if path=='/api/what-if/run':return {'dry_run':True,'audit_written':False,'live_state_mutated':False}
        if path.startswith('/api/decisions/'):return next(d for d in state['decisions']['decisions'] if d['decision_id']==path.rsplit('/',1)[-1])
        n=len(state['decisions']['decisions']);bad=path.endswith('bad-data');iid=f'i{n}';did=f'd{n}'
        state['incidents']['incidents'].append({'incident_id':iid,'lifecycle':'validated','assigned_resource_ids':[]})
        state['decisions']['decisions'].append({'incident_id':iid,'decision_id':did,'assigned_resource_ids':[],'state':'REJECTED_INPUT' if bad else 'HOLD_FOR_HUMAN','laya':None if bad else {'status':'ok'}})
        state['audit']['entries'].append({'action':'DECISION_EMITTED','decision_id':did});state['state'].update(incident_count=n+1,decision_count=n+1)
        return {'decision_ids':[did]}
    @contextmanager
    def session(*args,**kwargs):yield None,None
    monkeypatch.setattr(p,'session',session);monkeypatch.setattr(p,'read',read)
    r=p.scale('mock',42,21);assert r['status']=='passed' and r['invalid_rejected']==3 and r['latency']['n']==21
