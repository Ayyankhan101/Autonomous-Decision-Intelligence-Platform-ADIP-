"""Contract tests with a fake engine; use real integration test separately."""
import copy
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from .service import Workbench, candidate
from .app import make_app

class Response:
    status_code=200
    def __init__(self,data):self.data=data
    def json(self):return copy.deepcopy(self.data)

class Client:
    def __init__(self):
        self.s={'incidents':{'incidents':[{'incident_id':'i1','validation_status':'valid','lifecycle':'validated','assigned_resource_ids':[]}]},'decisions':{'decisions':[{'decision_id':'d1','incident_id':'i1','state':'HOLD_FOR_HUMAN','recommended_resources':['ambulance'],'assigned_resource_ids':[]}]},'resources':{'resources':[{'resource_id':'a1','status':'available','type':'ambulance','assigned_incident_id':None}]},'state':{'decision_count':1,'audit_write_failed':False},'audit':{'entries':[]}}
        self.calls=0
    def get(self,path):return Response({'ok':True} if 'verify' in path else self.s)
    def post(self,path,json):
        if 'impact' in path:return Response({'tier':'HIGH','requires_ack':True,'requires_context_code':True})
        self.calls+=1;assert json['impact_ack'] and json['context_code'];self.s['decisions']['decisions'].append(dict(self.s['decisions']['decisions'][0],decision_id='d2',state='OVERRIDE_ACTIVE',assigned_resource_ids=['a1']));self.s['incidents']['incidents'][0].update(lifecycle='resource_assigned',assigned_resource_ids=['a1']);self.s['resources']['resources'][0].update(status='assigned',assigned_incident_id='i1');self.s['audit']['entries'].append({'action':'OVERRIDE_APPLIED','decision_id':'d1','actor':json['operator_id'],'reason':json['reason'],'impact_tier':'HIGH'});self.s['state']['decision_count']=2;return Response({'decision_id':'d2'})

def work(tmp_path):
    c=Client();return Workbench(c,None,{'snapshot':copy.deepcopy(c.s),'raw_events':[],'checks':[{'passed':True}]},tmp_path)

def test_assignment(tmp_path):
    s=work(tmp_path);r=s.assign('d1','op','reviewed','OTHER',True);assert all(r['checks'].values());assert s.path.exists();assert s.client.calls==1

def test_stale_and_double_assignment(tmp_path):
    s=work(tmp_path);s.assign('d1','op','reviewed','OTHER',True)
    with pytest.raises(HTTPException):s.assign('d1','op','reviewed','OTHER',True)
    assert s.client.calls==1

@pytest.mark.parametrize('operator,reason,confirmed',[('', 'x', True),('op',' ',True),('op','x',False)])
def test_confirmation(tmp_path,operator,reason,confirmed):
    s=work(tmp_path)
    with pytest.raises(HTTPException):s.assign('d1',operator,reason,'OTHER',confirmed)
    assert s.client.calls==0

def test_rejected_input(tmp_path):
    s=work(tmp_path);s.client.s['incidents']['incidents'][0]['validation_status']='hard_rejected'
    with pytest.raises(HTTPException):s.preview('d1')

def test_no_available_resource(tmp_path):
    s=work(tmp_path);s.client.s['resources']['resources'][0]['status']='offline'
    with pytest.raises(HTTPException):s.preview('d1')

def test_failed_initial_proof(tmp_path):
    s=work(tmp_path);s.report['checks'][0]['passed']=False
    with pytest.raises(HTTPException):s.assign('d1','op','x','OTHER',True)
    assert s.client.calls==0

def test_browser_security(tmp_path):
    s=work(tmp_path)
    def builder():yield s
    with TestClient(make_app(port=8212,output=tmp_path,builder=builder),base_url='http://127.0.0.1:8212') as c:
        token=c.get('/state').json()['token'];payload={'decision_id':'d1','operator':'op','reason':'x','context':'OTHER','confirmed':True}
        assert c.post('/approve',json=payload).status_code==403
        assert c.post('/approve',json=payload,headers={'Origin':'http://evil.test','X-ADIP-Token':token}).status_code==403
        assert c.get('/state',headers={'Host':'evil.test'}).status_code==403
        response=c.post('/approve',json=payload,headers={'Origin':'http://127.0.0.1:8212','X-ADIP-Token':token});assert response.status_code==200;assert all(response.json()['checks'].values())
