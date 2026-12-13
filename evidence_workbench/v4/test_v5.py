import copy
import json
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from evidence_workbench.geography import prepare_recording, RECORDING, CENTROIDS
from .app import make_app
from .test_workbench import work, Response


def test_replay_transform(tmp_path):
    directory=tmp_path/'datasets/jevcity';directory.mkdir(parents=True)
    source=directory/'sim-session-v1.jsonl'
    rows=[{'event_id':f'evt-{i:06d}','incident_id':'inc-1','quality_hints':{'is_synthetic':True},'location':{'zone':'north','lat':51.5,'lon':-.1}} for i in range(2)]
    original='\n'.join(json.dumps(r) for r in rows)+'\n';source.write_text(original)
    manifest=prepare_recording(tmp_path);assert prepare_recording(tmp_path)==manifest
    derived=[json.loads(l) for l in (directory/RECORDING).read_text().splitlines()]
    assert source.read_text()==original
    assert len({r['event_id'] for r in derived})==2
    assert all(r['event_id'].startswith('replay-v5-') and (r['location']['lat'],r['location']['lon'])==CENTROIDS['north'] for r in derived)
    assert manifest['source_sha256']!=manifest['derived_sha256']
    (directory/RECORDING).write_text('modified')
    with pytest.raises(ValueError):prepare_recording(tmp_path)


def test_sandbox_no_mutation(tmp_path):
    s=work(tmp_path);before=copy.deepcopy(s.snapshot)
    s.client.post=lambda path,json:Response({'dry_run':True,'audit_written':False,'live_state_mutated':False})
    result=s.sandbox('remove_one_ambulance')
    assert all(result['checks'].values()) and s.snapshot==before and len(s.experiments)==1
    assert json.loads(s.path.read_text())['experiments'][0]==result


def test_failed_sandbox_blocks_assignment(tmp_path):
    s=work(tmp_path)
    def mutate(path,json):
        s.client.s['state']['decision_count']+=1
        return Response({'dry_run':True,'audit_written':False,'live_state_mutated':False})
    s.client.post=mutate
    assert not s.sandbox('second_emergency')['checks']['Dashboard unchanged']
    with pytest.raises(HTTPException):s.assign('d1','op','reason','OTHER',True)


def test_inject_checks_and_raw_review(tmp_path):
    s=work(tmp_path);s.client.s['state']['incident_count']=1
    def inject(path,json):
        s.client.s['state']['incident_count']+=1
        s.client.s['audit']['entries'].append({'decision_id':'d2','action':'DECISION_EMITTED'})
        s.report['raw_events'].append({'event_id':'evt-2','incident_id':'i2'})
        return Response({'incident_id':'i2','decision_ids':['d2']})
    s.client.post=inject
    result=s.inject({'incident_type':'accident','zone':'north','severity':'severe','multi_report':False})
    assert all(result['checks'].values());assert result['raw_reports'][0]['event_id']=='evt-2'


def test_new_routes_guarded(tmp_path):
    s=work(tmp_path)
    def builder():yield s
    with TestClient(make_app(port=8213,output=tmp_path,builder=builder),base_url='http://127.0.0.1:8213') as c:
        payload={'scenario':'second_emergency'}
        assert c.post('/sandbox',json=payload).status_code==403
        token=c.get('/state').json()['token'];h={'Origin':'http://127.0.0.1:8213','X-ADIP-Token':token}
        assert c.post('/sandbox',json={'scenario':'close_road'},headers=h).status_code==422
        assert c.post('/scenario',json={'incident_type':'invalid','zone':'north','severity':'minor'},headers=h).status_code==422
