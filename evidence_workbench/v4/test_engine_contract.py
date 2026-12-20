"""Real JevCity regression test (run on the user's repository)."""
import os
import pytest

@pytest.mark.integration
def test_assignment_risk_contract(monkeypatch):
    monkeypatch.setenv('JEVCITY_FEED_MODE','mock');monkeypatch.setenv('JEVCITY_AUDIT_PATH',':memory:');monkeypatch.setenv('JEVCITY_RATE_LIMIT','0')
    from fastapi.testclient import TestClient
    from jevcity.api.app import build_engine,create_app
    from jevcity.schemas import FeedMode,LayaMode
    engine=build_engine(mode=LayaMode.MOCK,audit_path=':memory:',feed_mode=FeedMode.MOCK)
    headers={'Authorization':'Bearer '+os.environ['ADIP_API_TOKEN']} if os.environ.get('ADIP_API_TOKEN') else {}
    with TestClient(create_app(engine),headers=headers) as c:
        r=c.post('/api/simulation/start',json={'session_seed':42,'scenario_seed':7,'recording':'sim-session-v1.jsonl'});assert r.status_code==200
        snapshot=c.get('/api/dashboard?audit_limit=1000').json()
        from .service import candidate
        held=[d for d in snapshot['decisions']['decisions'] if d['state']=='HOLD_FOR_HUMAN' and d['recommended_resources'] and any(x['status']=='available' and x['type'] in d['recommended_resources'] for x in snapshot['resources']['resources'])]
        assert held, 'Expected at least one eligible held scenario in the recording'
        did=held[0]['decision_id'];candidate(snapshot,did);body={'decision_id':did,'override_type':'ASSIGN_RESOURCES'}
        p=c.post('/api/overrides/impact',json=body);assert p.status_code==200;assert p.json()['tier']=='HIGH';assert p.json()['requires_context_code']
        body.update(operator_id='test-operator',reason='simulated review')
        assert c.post('/api/overrides',json=body).status_code==422
        assert c.post('/api/overrides',json={**body,'impact_ack':True,'context_code':'OTHER'}).status_code==200
        assert c.get('/api/audit/verify').json()['ok']
