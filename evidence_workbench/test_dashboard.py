import json
from fastapi.testclient import TestClient
from evidence_workbench.dashboard import research_summary
from evidence_workbench.test_city import app_fixture


def test_missing_reports(tmp_path):
    r=research_summary(tmp_path)
    assert len(r['reports'])==7
    assert all(x['status']=='missing' and x['metrics']==[] for x in r['reports'])


def test_route_report_is_real_not_constant(tmp_path):
    p=tmp_path/'route-normal-v4.json'; data={'summary':{'connected_candidates':2,'candidate_routes':3,'comparable_incidents':1,'mean_simulated_savings_minutes':.25},'graph_topology':{'largest_component_fraction':.8},'dashboard_snapshot_unchanged':True};p.write_text(json.dumps(data));before=p.read_bytes()
    row=research_summary(tmp_path)['reports'][0]
    assert row['status']=='available' and row['metrics'][0]['value']==2 and row['metrics'][1]['value']==3
    assert row['metrics'][3]['value']==.25 and p.read_bytes()==before


def test_unreadable_report(tmp_path):
    (tmp_path/'route-normal-v4.json').write_text('{broken')
    assert research_summary(tmp_path)['reports'][0]['status']=='unreadable'


def test_hybrid_uses_proxy_label_scope(tmp_path):
    p=tmp_path/'intelligence-m2b-ai/hybrid-evaluation.json';p.parent.mkdir();p.write_text(json.dumps({'test':{'priority':{'selected':{'accuracy':.37,'n':29,'critical_missed':3}},'resource':{'selected':{'accuracy':.77}},'review':{'selected':{'accuracy':.87,'review_required_missed_or_missing':0}}}}))
    row=research_summary(tmp_path)['reports'][3]
    assert row['metrics'][0]['value']==.37 and 'not independent human' in row['limits']


def test_research_endpoint_and_frame_policy(tmp_path,monkeypatch):
    from evidence_workbench.v4 import app as module
    fixture,s=app_fixture(tmp_path);monkeypatch.setattr(module,'ROOT',tmp_path)
    def builder():yield fixture.state.service
    with TestClient(module.make_app(port=8217,builder=builder,output=tmp_path),base_url='http://127.0.0.1:8217') as c:
        root=c.get('/');city=c.get('/city?embed=1')
        assert root.status_code==city.status_code==200
        assert "frame-ancestors 'none'" in root.headers['Content-Security-Policy']
        assert "frame-ancestors 'self'" in city.headers['Content-Security-Policy']
        assert "frame-src 'self'" in root.headers['Content-Security-Policy']
        assert c.get('/dashboard.css').status_code==200
        core=c.get('/ui-core.js')
        assert core.status_code==200
        assert core.headers['content-type'].startswith('application/javascript')
        assert 'root.AdipUI=api' in core.text
        for page, script in ((root,'app.js'),(city,'city.js')):
            assert page.text.index('src="/ui-core.js"') < page.text.index(f'src="/{script}"')
        assert c.get('/ui-core.js',headers={'Host':'evil.example'}).status_code==403
        assert c.get('/research/summary').json()['reports'][0]['status']=='missing'
        assert c.get('/research/summary',headers={'Host':'evil.example'}).status_code==403
        assert c.post('/approve',json={}).status_code==403
        assert all(f'data-tab="{x}"' in root.text for x in ('operations','intelligence','governance'))
        assert 'data-tab="research"' not in root.text
        assert 'id="city-frame"' in root.text



def test_ordered_css_modules(tmp_path, monkeypatch):
    from evidence_workbench.v4 import app as module
    fixture, _ = app_fixture(tmp_path)
    monkeypatch.setattr(module, 'ROOT', tmp_path)
    def builder():
        yield fixture.state.service
    with TestClient(module.make_app(port=8217, builder=builder, output=tmp_path),
                    base_url='http://127.0.0.1:8217') as c:
        for kind, last in (('dashboard', 'features'), ('city', 'accessibility')):
            names = [kind+'-base.css', 'ui-theme.css', kind+'-layout.css', kind+'-'+last+'.css']
            entry = c.get('/'+kind+'.css')
            assert entry.status_code == 200
            assert [line for line in entry.text.splitlines() if line.startswith('@import')] == [
                f'@import url("/ui-styles/{name}");' for name in names
            ]
            for name in names:
                asset = c.get('/ui-styles/'+name)
                assert asset.status_code == 200 and asset.text.strip()
                assert asset.headers['content-type'].startswith('text/css')
                assert asset.headers['X-Content-Type-Options'] == 'nosniff'
                assert "style-src 'self'" in asset.headers['Content-Security-Policy']
                assert c.get('/ui-styles/'+name, headers={'Host':'evil.example'}).status_code == 403
        theme = c.get('/ui-styles/ui-theme.css').text
        assert ':root[data-theme=light]' in theme and '--identity:#69ece0' in theme
        assert c.get('/ui-styles/app.py').status_code == 404
        assert c.get('/ui-styles/unknown.css').status_code == 404
