import copy
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from fastapi import HTTPException
from fastapi.testclient import TestClient
import pytest
from evidence_workbench.audit import audit, meaningful, inventory_issues
from evidence_workbench.city import scene
from evidence_workbench.test_city import record, graph
from evidence_workbench.test_release import make_api
from evidence_workbench.release import verify
from evidence_workbench.v4.test_workbench import work, Response


def test_same_vertex_not_motion():
    assert not meaningful({'status':'ok','path':[[0,0]],'road_km':0,'connector_km':1})
    assert not meaningful({'status':'ok','path':[[0,0],[1,1]],'road_km':0})
    assert meaningful({'status':'ok','path':[[0,0],[1,1]],'road_km':1})


def test_stale_incident_link_rejects(tmp_path):
    s=work(tmp_path);s.client.s['incidents']['incidents'][0]['assigned_resource_ids']=['a1']
    with pytest.raises(HTTPException) as e:s.assign('d1','op','reason','OTHER',True)
    assert e.value.status_code==409 and s.client.calls==0


def test_inconsistent_available_link_rejects(tmp_path):
    s=work(tmp_path);s.client.s['resources']['resources'][0]['assigned_incident_id']='other'
    with pytest.raises(HTTPException) as e:s.assign('d1','op','reason','OTHER',True)
    assert e.value.status_code==409 and s.client.calls==0


def test_queued_approval_rechecks_blocked(tmp_path):
    s=work(tmp_path); entered=threading.Event(); lock=threading.RLock()
    class Gate:
        def __enter__(self):
            entered.set();lock.acquire();return self
        def __exit__(self,*args):lock.release()
    s.lock=Gate()
    with ThreadPoolExecutor(max_workers=1) as executor:
        with lock:
            f=executor.submit(s.assign,'d1','op','reason','OTHER',True)
            assert entered.wait(2)
            s.blocked=True
        with pytest.raises(HTTPException) as e:f.result(timeout=2)
    assert e.value.status_code==409 and s.client.calls==0


def test_concurrent_duplicate_approval(tmp_path):
    s=work(tmp_path)
    def run():
        try:return s.assign('d1','op','reason','OTHER',True)
        except HTTPException as exc:return exc.status_code
    with ThreadPoolExecutor(max_workers=2) as executor: a,b=list(executor.map(lambda _:run(),range(2)))
    assert sum(isinstance(r,dict) for r in (a,b))==1 and 409 in (a,b) and s.client.calls==1


def test_export_failure_latches_block(tmp_path,monkeypatch):
    s=work(tmp_path); before=s.path.read_bytes()
    def fail(*args,**kwargs):raise OSError('disk full fixture')
    monkeypatch.setattr(Path,'replace',fail)
    with pytest.raises(HTTPException) as e:s.assign('d1','op','reason','OTHER',True)
    assert e.value.status_code==503 and s.blocked and s.client.calls==1
    assert s.path.read_bytes()==before and s.snapshot['state']['decision_count']==2
    with pytest.raises(HTTPException) as e:s.assign('d1','op','reason','OTHER',True)
    assert e.value.status_code==409


def test_uncertain_engine_failure_latches_block(tmp_path):
    s=work(tmp_path);old=s.client.post
    def fail(path,json):
        if 'impact' in path:return old(path,json)
        raise TimeoutError('unknown outcome')
    s.client.post=fail
    with pytest.raises(TimeoutError):s.assign('d1','op','reason','OTHER',True)
    assert s.blocked


@pytest.mark.parametrize('kind',['partial','duplicate','extra_fleet','other_claim'])
def test_no_partial_playback(kind):
    s=record(True);i=s['incidents']['incidents'][0];d=s['decisions']['decisions'][0]
    if kind=='partial':d['assigned_resource_ids'].append('a2')
    elif kind=='duplicate':i['assigned_resource_ids'].append('a1')
    elif kind=='extra_fleet':s['resources']['resources'].append(dict(s['resources']['resources'][0],resource_id='a2'))
    else:s['incidents']['incidents'].append(dict(i,incident_id='other'))
    assert not scene(s,graph(),'i1')['playbacks']
    assert inventory_issues(s)


def test_audit_read_only_and_motion_candidate(tmp_path,monkeypatch):
    app,s,API=make_api(tmp_path,monkeypatch)
    with TestClient(app) as c:
        r=audit(API(c));assert r['passed'],r
        assert r['suggested_motion_test']['incident_id']=='i1'
        assert not r['road_motion_demonstrated'] and s.client.calls==0
        r=audit(API(c),True);assert not r['passed'] and s.client.calls==0
        v=verify(API(c),approval={'incident_id':'i1','operator':'test','reason':'simulation'})
        assert v['passed'] and v['road_motion_demonstrated']
        r=audit(API(c),True);assert r['passed'],r
        assert r['road_motion_demonstrated'] and not r['browser_verified'] and s.client.calls==1


def test_zero_route_approval_not_motion(tmp_path,monkeypatch):
    app,s,API=make_api(tmp_path,monkeypatch)
    s.client.s['incidents']['incidents'][0].update(lat=34.008,lon=71.578)
    s.snapshot=copy.deepcopy(s.client.s);s.report['snapshot']=copy.deepcopy(s.client.s)
    with TestClient(app) as c:
        v=verify(API(c),approval={'incident_id':'i1','operator':'test','reason':'simulation'})
        assert v['passed'] and not v['road_motion_demonstrated']
        r=audit(API(c),True);assert not r['passed'] and r['authorized_routes'][0]['path_vertices']==1


def test_malformed_post_mutation_state_blocks(tmp_path):
    s=work(tmp_path);old=s.client.post
    def corrupt(path,json):
        result=old(path,json)
        if 'impact' not in path:s.client.s['incidents']['incidents'].clear()
        return result
    s.client.post=corrupt
    with pytest.raises(StopIteration):s.assign('d1','op','reason','OTHER',True)
    assert s.blocked and s.client.calls==1
