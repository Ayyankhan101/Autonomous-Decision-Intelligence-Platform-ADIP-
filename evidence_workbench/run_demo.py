#!/usr/bin/env python3
"""Execute an isolated JevCity proof run and serve its evidence locally."""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

HERE = Path(__file__).resolve().parent
# Derived Peshawar replay (geography.RECORDING; a test keeps them equal). The legacy v1 file has
# London coordinates, so the service-area guardrail holds every one of its reports.
RECORDING = 'sim-session-peshawar-v5.jsonl'


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def collect(client, engine, root, mode, *, recording=RECORDING):
    checks = []
    actions = []

    def check(name, condition, detail):
        checks.append({'name': name, 'passed': bool(condition), 'detail': detail})

    def call(method, path, body=None):
        t = time.perf_counter()
        kw = {} if body is None else {'json': body}
        response = client.request(method, path, **kw)
        elapsed = round((time.perf_counter() - t)*1000, 2)
        try:
            data = response.json()
        except ValueError:
            data = {'error': 'Response was not JSON'}
        actions.append({'method': method, 'path': path, 'input': body,
                        'status': response.status_code, 'elapsed_ms': elapsed,
                        'output': data})
        return response.status_code, data

    recording_path = root / 'datasets/jevcity' / recording
    reports = [json.loads(line) for line in recording_path.read_text().splitlines() if line.strip()]
    rc, replay = call('POST', '/api/simulation/start', {'session_seed': 42, 'scenario_seed': 7, 'recording': recording, 'speed': 5.0})
    check('Historical replay processed', rc == 200 and replay.get('ok') is True and bool(replay.get('decision_ids')), f'{len(reports)} input reports; {len(replay.get("decision_ids", []))} decision IDs returned')
    cases = [
        {'incident_type': 'accident', 'zone': 'east', 'severity': 'severe', 'source_id': 'proof-road-01', 'multi_report': True},
        {'incident_type': 'fire', 'zone': 'west', 'severity': 'severe', 'source_id': 'proof-fire-01'},
        {'incident_type': 'flood', 'zone': 'south', 'severity': 'moderate', 'source_id': 'proof-flood-01'},
    ]
    for body in cases:
        rc, result = call('POST', '/api/simulation/incident', body)
        check(f'New {body["incident_type"]} processed', rc == 200 and bool(result.get('decision_ids')), f'HTTP {rc}; incident {result.get("incident_id", "not recorded")}')
    rc, bad = call('POST', '/api/simulation/bad-data', {'mode': 'out_of_range'})
    rc2, before = call('GET', '/api/dashboard?audit_limit=1000')
    if rc2 != 200:
        raise RuntimeError(f'Cannot read dashboard: HTTP {rc2}: {before}')
    decisions = before['decisions']['decisions']
    bad_ids = set(bad.get('decision_ids', []))
    rejected = [d for d in decisions if d['decision_id'] in bad_ids and d['state'] == 'REJECTED_INPUT']
    check('Invalid input rejected before AI', rc == 200 and bool(rejected) and all(not d.get('laya') and not d.get('assigned_resource_ids') for d in rejected), f'{len(rejected)} rejected decision(s); no Laya call or assignment expected')
    sandbox_rc, sandbox = call('POST', '/api/what-if/run', {'scenario': 'remove_one_ambulance'})
    rc2, after = call('GET', '/api/dashboard?audit_limit=1000')
    if rc2 != 200:
        raise RuntimeError(f'Cannot read post-sandbox dashboard: HTTP {rc2}')
    check('What-If does not change live records', sandbox_rc == 200 and sandbox.get('dry_run') is True and sandbox.get('audit_written') is False and sandbox.get('live_state_mutated') is False and before == after, 'Compared full dashboard snapshots before and after sandbox')
    rc, integrity = call('GET', '/api/audit/verify')
    check('Audit hash chain verified', rc == 200 and integrity.get('ok') is True and not after['state'].get('audit_write_failed'), f'{integrity.get("entry_count", "unknown")} audit entries')
    entries = after['audit']['entries']
    audited_ids = {e.get('decision_id') for e in entries if e.get('action') == 'DECISION_EMITTED'}
    check('Every decision has an audit entry', bool(decisions) and all(d['decision_id'] in audited_ids for d in decisions), f'{len(decisions)} decisions; {len(audited_ids)} audited decision IDs')
    check('Policy reasons recorded', bool(decisions) and all(d.get('matched_rules') and d.get('reasons') for d in decisions), 'Every decision must expose matched rules and reasons')
    check('Dashboard totals match records', after['state']['decision_count'] == len(decisions) and after['state']['incident_count'] == len(after['incidents']['incidents']), 'State counters versus returned lists')
    valid = [d for d in decisions if d['state'] != 'REJECTED_INPUT']
    successful_model = [d for d in valid if (d.get('laya') or {}).get('status') == 'ok']
    check(f'{mode.upper()} Laya response recorded', bool(valid) and len(successful_model) == len(valid), f'{len(successful_model)}/{len(valid)} non-rejected decisions have successful Laya responses; this is not an accuracy metric')
    # Include actual injected raw event records, including deliberately invalid rows.
    raw_events = json.loads(json.dumps(engine.simulation.raw_events, default=str))
    event_ids = [r.get('event_id') for r in raw_events]
    check('Unique replay and injection event IDs', None not in event_ids and len(event_ids) == len(set(event_ids)), f'{len(event_ids)} raw reports')
    evpath = root / 'evals/results/calibration-jevcity-20261208.json'
    mlpath = root / 'datasets/jevcity/ml/dataset.jsonl'
    evaluation = None
    if evpath.is_file():
        evaluation = {'source': str(evpath.relative_to(root)), 'sha256': sha(evpath), 'artifact': json.loads(evpath.read_text())}
    return {
        'schema': 'adip.proof.v1', 'generated_at': datetime.now(timezone.utc).isoformat(),
        'revision': subprocess.run(['git','-C',str(root),'rev-parse','HEAD'], capture_output=True, text=True).stdout.strip() or 'unknown',
        'mode': mode, 'source_kind': 'seeded_simulator', 'seeds': [42,7],
        'dataset': {'file': str(recording_path.relative_to(root)), 'sha256': sha(recording_path),
                    'report_count': len(reports), 'incident_count': len({r['incident_id'] for r in reports}),
                    'ml_training_rows': sum(bool(line.strip()) for line in mlpath.read_text().splitlines()) if mlpath.is_file() else None},
        'checks': checks, 'actions': actions, 'raw_events': raw_events, 'snapshot': after,
        'what_if': sandbox if sandbox_rc == 200 else None,
        'audit_verification': integrity, 'stored_evaluation': evaluation,
        'decision_states': dict(Counter(d['state'] for d in decisions)),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', type=Path, default=Path.cwd(), help='Path to your ADIP repository')
    parser.add_argument('--mode', choices=['mock','live'], default='mock', help='Mock is deterministic demo; live uses the real Laya checkpoint on Apple Silicon')
    parser.add_argument('--output', type=Path, default=HERE / 'proof-output')
    parser.add_argument('--port', type=int, default=8210)
    parser.add_argument('--no-serve', action='store_true')
    parser.add_argument('--review', action='store_true', help='Interactively review a held incident and assign resources in the isolated simulation')
    args = parser.parse_args()
    root = args.repo.resolve()
    if not (root / 'jevcity/api/app.py').is_file() or not (root / 'datasets/jevcity' / RECORDING).is_file():
        parser.error('Run from your ADIP project folder or specify --repo /path/to/ADIP')
    if args.mode == 'live' and (sys.platform != 'darwin' or os.uname().machine != 'arm64'):
        parser.error('The live MLX checkpoint requires an Apple Silicon Mac')
    # Protect the operator's existing audit database and avoid external live feeds.
    os.environ['JEVCITY_AUDIT_PATH'] = ':memory:'
    os.environ['JEVCITY_FEED_MODE'] = 'mock'
    # Isolated, bounded proof run; no live service or external feed.
    os.environ['JEVCITY_RATE_LIMIT'] = '0'
    sys.path.insert(0, str(root))
    from fastapi.testclient import TestClient
    from jevcity.api.app import build_engine, create_app
    from jevcity.schemas import FeedMode, LayaMode
    engine = build_engine(mode=LayaMode(args.mode), audit_path=':memory:', feed_mode=FeedMode.MOCK)
    headers = {}
    if os.environ.get('ADIP_API_TOKEN'):
        headers['Authorization'] = 'Bearer ' + os.environ['ADIP_API_TOKEN']
    print(f'Running isolated {args.mode.upper()} proof using real JevCity code...', flush=True)
    with TestClient(create_app(engine), headers=headers) as client:
        report = collect(client, engine, root, args.mode)
        from diagnostics import analyze
        report['diagnostics'] = analyze(report)
        if args.review:
            from supervised import review
            report['supervised_review'] = review(client, report)
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    report_path = output / ('proof-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ') + '.json')
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding='utf-8')
    for check in report['checks']:
        print(('PASS' if check['passed'] else 'FAIL') + ': ' + check['name'] + ' — ' + check['detail'])
    print(f'Evidence saved: {report_path}', flush=True)
    failures = sum(not check['passed'] for check in report['checks'])
    for check in report.get('supervised_review', {}).get('checks', []):
        print(('PASS' if check['passed'] else 'FAIL') + ': ' + check['name'])
        failures += int(not check['passed'])
    if args.no_serve:
        return int(bool(failures))
    from fastapi import FastAPI
    from fastapi.responses import FileResponse, JSONResponse
    import uvicorn
    viewer = FastAPI(title='ADIP Proof Lab', docs_url=None, redoc_url=None, openapi_url=None)
    @viewer.get('/')
    def index():
        return FileResponse(HERE / 'index.html', media_type='text/html')
    @viewer.get('/external-benchmark.json')
    def external_benchmark():
        path = output / 'external-benchmark.json'
        return JSONResponse(json.loads(path.read_text()) if path.is_file() else None, headers={'Cache-Control': 'no-store'})
    @viewer.get('/review-benchmark.json')
    def review_benchmark():
        path = output / 'review-benchmark.json'
        return JSONResponse(json.loads(path.read_text()) if path.is_file() else None, headers={'Cache-Control': 'no-store'})
    @viewer.get('/benchmark-v3.json')
    def benchmark_v3():
        path = output / 'benchmark-v3.json'
        return JSONResponse(json.loads(path.read_text()) if path.is_file() else None, headers={'Cache-Control': 'no-store'})
    @viewer.get('/proof.json')
    def proof():
        return JSONResponse(report, headers={'Cache-Control': 'no-store'})
    print(f'Open http://127.0.0.1:{args.port} — {failures} failed proof checks', flush=True)
    uvicorn.run(viewer, host='127.0.0.1', port=args.port, log_level='warning')
    return int(bool(failures))

if __name__ == '__main__':
    raise SystemExit(main())
