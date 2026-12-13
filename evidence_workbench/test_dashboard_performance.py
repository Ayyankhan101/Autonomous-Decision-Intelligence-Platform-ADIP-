import json
from evidence_workbench.dashboard import research_summary


def report(tmp_path, name, suite, mode, runs):
    p = tmp_path / name
    p.write_text(json.dumps({'schema': 'adip.performance.v1', 'suite': suite, 'mode': mode, 'status': 'passed', 'runs': runs}))
    return p


def test_scale_values_and_read_only(tmp_path):
    p = report(tmp_path, 'perf-scale-mock.json', 'scale', 'mock', [{'requested': 50, 'processed': 50, 'seed': 42, 'status': 'passed', 'latency': {'median_ms': 4.5, 'p95_ms': 7, 'p99_ms': 8, 'n': 50}, 'inputs_per_second': 20, 'peak_process_rss_mib': 100}])
    before = p.read_bytes()
    r = research_summary(tmp_path)
    assert len(r['reports']) == 7
    x = r['performance'][0]
    assert x['status'] == 'available' and x['runs'][0]['latency']['p95_ms'] == 7
    assert x['runs'][0]['inputs_per_second'] == 20 and p.read_bytes() == before


def test_missing_invalid_and_numeric_sanitization(tmp_path):
    report(tmp_path, 'perf-scale-live.json', 'scale', 'mock', [])
    report(tmp_path, 'perf-scale-mock.json', 'scale', 'mock', [{'status':'incomplete', 'latency':{'median_ms': -1,'p95_ms': float('nan'),'p99_ms':True}, 'inputs_per_second':0}])
    r = research_summary(tmp_path)['performance']
    assert r[0]['runs'][0]['latency'] == dict(n=None, median_ms=None, p95_ms=None, p99_ms=None, max_ms=None)
    assert r[0]['runs'][0]['inputs_per_second'] == 0
    assert r[1]['status'] == 'unreadable' and r[2]['status'] == 'missing'


def test_routing_and_contention_keep_distinct_units(tmp_path):
    report(tmp_path,'perf-routing.json','routing','mock',[{'seed':73,'status':'passed','queries':20,'latency':{'normal':{'median_ms':12},'heavy':{'median_ms':16},'closure':{'median_ms':18}}}])
    report(tmp_path,'perf-contention-live.json','contention','live',[{'workers':5,'seed':42,'status':'passed','duplicate_race':{'requests':5,'successes':1,'conflicts':4,'latency':{'p95_ms':18}},'distinct_race':None}])
    r = research_summary(tmp_path)['performance']
    assert r[2]['runs'][0]['conditions']['heavy']['median_ms'] == 16
    assert r[3]['runs'][0]['duplicate_race']['conflicts'] == 4
    assert r[3]['runs'][0]['distinct_race'] is None


def test_path_escape_and_report_limit(tmp_path):
    root = tmp_path / 'output'; root.mkdir()
    p = report(tmp_path,'outside.json','scale','mock',[])
    (root/'perf-scale-mock.json').symlink_to(p)
    report(root,'perf-scale-live.json','scale','live',[{}]*21)
    r = research_summary(root)['performance']
    assert r[0]['status'] == r[1]['status'] == 'unreadable'
