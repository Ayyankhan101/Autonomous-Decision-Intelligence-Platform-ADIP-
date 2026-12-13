"""Run against the actual JevCity engine, not the test double."""
from fastapi.testclient import TestClient
from .app import make_app


def test_v5_real_mock_engine(monkeypatch,tmp_path):
    for k,v in {'JEVCITY_FEED_MODE':'mock','JEVCITY_AUDIT_PATH':':memory:','JEVCITY_RATE_LIMIT':'0'}.items():
        monkeypatch.setenv(k,v)
    with TestClient(make_app(mode='mock',port=8213,output=tmp_path),base_url='http://127.0.0.1:8213') as c:
        initial=c.get('/state').json()
        assert all(x['passed'] for x in initial['initial_proof']['checks']),initial['initial_proof']['checks']
        assert initial['initial_proof']['geography']['source_kind']=='derived_seeded_simulator'
        headers={'Origin':'http://127.0.0.1:8213','X-ADIP-Token':initial['token']}
        r=c.post('/scenario',headers=headers,json={'incident_type':'accident','zone':'north','severity':'severe','multi_report':True})
        assert r.status_code==200,r.text
        assert all(r.json()['checks'].values()),r.json()
        after=c.get('/state').json()
        assert after['snapshot']['state']['incident_count']==initial['snapshot']['state']['incident_count']+1
        s=c.post('/sandbox',headers=headers,json={'scenario':'second_emergency'})
        assert s.status_code==200,s.text
        assert all(s.json()['checks'].values()),s.json()
        assert c.get('/state').json()['snapshot']==after['snapshot']
