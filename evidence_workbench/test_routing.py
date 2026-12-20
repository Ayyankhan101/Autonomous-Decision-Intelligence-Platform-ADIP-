import copy
import json
import pytest
from evidence_workbench.routing import Graph, plan, load_graph, point


def way(wid, cls, pts): return {'id':wid,'cls':cls,'pts':pts}


def graph():
    return Graph([way(1,'tertiary',[(0,0),(1,0),(2,0)]),
                  way(2,'trunk',[(0,0),(0,0.5),(2,0.5),(2,0)]),
                  way(3,'primary',[(8,8),(9,8)])])


def coords(x,z):return {'lat':34.008-z/95,'lon':71.578+x/95}


def snapshot():
    return {'incidents':{'incidents':[dict(incident_id='i1',incident_type='accident',zone='central',validation_status='valid',lifecycle='validated',**coords(2,0))]},
            'decisions':{'decisions':[{'decision_id':'d1','incident_id':'i1','state':'HOLD_FOR_HUMAN','priority':'HIGH'}]},
            'resources':{'resources':[
                dict(resource_id='local',type='ambulance',status='available',zone='central',**coords(0,0)),
                dict(resource_id='fast',type='ambulance',status='available',zone='east',**coords(2,0.5)),
                dict(resource_id='wrong',type='fire_truck',status='available',zone='central',**coords(2,0)),
                dict(resource_id='busy',type='ambulance',status='busy',zone='east',assigned_incident_id='i2',**coords(2,0)),
                dict(resource_id='far',type='ambulance',status='available',zone='west',**coords(8,8))]}}


def test_fastest_not_shortest():
    r=graph().route((0,0),(2,0));assert r['status']=='ok' and r['way_ids']==[2]
    assert graph().route((0,0),(2,0),closed=[2])['way_ids']==[1]


def test_closure_disconnects():assert graph().route((0,0),(2,0),closed=[1,2])['status']=='disconnected'


def test_disconnected_no_beeline():assert graph().route((0,0),(8,8))['status']=='disconnected'


def test_congestion_increases_cost():assert graph().route((0,0),(2,0),4)['estimated_minutes']>graph().route((0,0),(2,0),1)['estimated_minutes']


def test_validation():
    with pytest.raises(ValueError):graph().route((0,0),(2,0),float('nan'))
    with pytest.raises(ValueError):graph().route((0,0),(2,0),closed=[999])
    assert graph().route((15,15),(2,0))['status']=='snap_too_far'
    assert point({'lat':51.5,'lon':-.1,'zone':'central'})[0] is None


def test_rank_and_exclusions_read_only():
    s=snapshot();before=copy.deepcopy(s);r=plan(s,'i1',graph());assert s==before
    assert r['best_preview']=='fast' and r['baseline_local_first']=='local' and r['baseline_savings_minutes']>0
    assert {x['resource_id'] for x in r['excluded']}=={'wrong','busy'}
    assert r['candidates'][-1]['route']['status']=='disconnected';json.dumps(r,allow_nan=False)


def test_existing_assignment_preserved():
    s=snapshot();s['resources']['resources'][0].update(status='assigned',assigned_incident_id='i1');r=plan(s,'i1',graph());assert r['status']=='already_assigned' and r['best_preview'] is None and r['existing_assignments'][0]['resource_id']=='local'


def test_invalid_or_low_priority():
    s=snapshot();s['decisions']['decisions'][0]['priority']='LOW';assert plan(s,'i1',graph())['status']=='low_priority'
    s['incidents']['incidents'][0]['validation_status']='invalid';assert plan(s,'i1',graph())['status']=='unavailable'


def test_parse_existing_typescript_format(tmp_path):
    p=tmp_path/'roads.ts';p.write_text('export const PESHAWAR_ROADS: RoadWay[] = '+json.dumps([way(1,'primary',[(0,0),(1,0)])])+';\n')
    g=load_graph(p);assert len(g.nodes)==2 and g.route((0,0),(1,0))['status']=='ok'


def test_approximate_zone_fallback():
    assert point({'lat':None,'lon':None,'zone':'central'})[1]=='synthetic_zone_centroid'
    assert point({'lat':34.0,'lon':None,'zone':'central'})[0] is None


def test_route_endpoint_guard_and_no_mutation(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from evidence_workbench.v4 import app as app_module
    import threading
    class Service:
        lock=threading.RLock()
        def __init__(self):self.snapshot=snapshot()
        def current(self):return self.snapshot
    service=Service();before=copy.deepcopy(service.snapshot)
    def builder():yield service
    road=tmp_path/'dashboard/src/data/peshawarRoads.ts';road.parent.mkdir(parents=True)
    road.write_text('export const PESHAWAR_ROADS: RoadWay[] = '+json.dumps([way(1,'primary',[(0,0),(2,0)]),way(2,'primary',[(2,0),(2,.5)])])+';')
    monkeypatch.setattr(app_module,'ROOT',tmp_path)
    with TestClient(app_module.make_app(port=8213,builder=builder),base_url='http://127.0.0.1:8213') as client:
        r=client.get('/route-plan',params={'incident_id':'i1'});assert r.status_code==200 and r.json()['best_preview']=='fast'
        assert client.get('/route-plan?incident_id=unknown').status_code==404
        assert client.get('/route-plan?incident_id=i1&closed_way=999').status_code==422
        assert client.get('/route-plan?incident_id=i1&congestion=9').status_code==422
        assert client.get('/route-plan?incident_id=i1',headers={'Host':'evil.example'}).status_code==403
    assert service.snapshot==before


def test_summary_no_comparisons():
    from evidence_workbench.routing import summarize
    assert summarize([])['mean_simulated_savings_minutes'] is None
    p=plan(snapshot(),'i1',graph());s=summarize([p]);assert s['previewable']==1 and s['comparable_incidents']==1 and s['mean_simulated_savings_minutes']>0
