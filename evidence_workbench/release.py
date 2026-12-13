"""Offline preflight and explicit, reproducible simulation acceptance checks."""
from __future__ import annotations
import argparse
import hashlib
import json
import platform
import shutil
import socket
import subprocess
from datetime import datetime, timezone
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, build_opener, ProxyHandler

from .config import ROOT, OUTPUT, ROAD_PATH, BUILDING_PATH, HOST, PORT

SCOPE = 'Research simulation only; estimated routes, no real dispatch, GPS or field accuracy.'


def digest(path):
    with Path(path).open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def canonical_hash(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def revision(root):
    def git(*args):
        return subprocess.run(['git', '-C', str(root), *args], capture_output=True, text=True, check=True, timeout=10).stdout.strip()
    try:
        return {'commit': git('rev-parse', 'HEAD'), 'dirty': bool(git('status', '--porcelain'))}
    except (OSError, subprocess.SubprocessError):
        return {'commit': None, 'dirty': None}


def doctor(port=PORT, mode='mock'):
    from .road_network import inspect
    from .buildings import load
    from .dashboard import REPORTS
    result = {'schema': 'adip.release.doctor.v1', 'scope': SCOPE, 'revision': revision(ROOT),
              'platform': platform.platform(), 'python': platform.python_version(), 'mode': mode,
              'dependencies': {}, 'datasets': {}, 'reports': [], 'checks': {}}
    checks = result['checks']
    for name in ('fastapi', 'uvicorn', 'httpx', 'anyio', 'pydantic'):
        try: result['dependencies'][name] = version(name)
        except PackageNotFoundError: result['dependencies'][name] = None
    checks['Runtime dependencies installed'] = all(result['dependencies'].values())
    checks['Requested inference platform supported'] = mode == 'mock' or (platform.system() == 'Darwin' and platform.machine() == 'arm64')
    checks['Live inference package installed if requested'] = mode == 'mock'
    if mode == 'live':
        import importlib.util
        checks['Live inference package installed if requested'] = importlib.util.find_spec('laya_mlx') is not None
    try:
        result['datasets']['roads'] = inspect(ROAD_PATH.read_bytes())
        checks['Road topology validated'] = result['datasets']['roads']['largest_component_fraction'] >= .95
    except (OSError, ValueError, TypeError, KeyError) as exc:
        result['datasets']['roads'] = {'error': str(exc)}; checks['Road topology validated'] = False
    try:
        b, _, sha = load(BUILDING_PATH, BUILDING_PATH.stat().st_mtime_ns)
        from collections import Counter
        result['datasets']['buildings'] = {'sha256': sha, 'count': len(b['buildings']), 'height_sources': dict(Counter(x['height_source'] for x in b['buildings'])), 'source': b['source']}
        checks['Building geometry validated'] = bool(b['buildings'])
    except (OSError, ValueError, KeyError, TypeError) as exc:
        result['datasets']['buildings'] = {'error': str(exc)}; checks['Building geometry validated'] = False
    recording = ROOT / 'datasets/jevcity/sim-session-peshawar-v5.jsonl'
    checks['Synthetic replay exists'] = recording.is_file()
    if recording.is_file(): result['datasets']['replay'] = {'file': str(recording.relative_to(ROOT)), 'sha256': digest(recording)}
    for _, name, _ in REPORTS:
        path = OUTPUT/name
        if path.is_file() and path.resolve().is_relative_to(OUTPUT.resolve()):
            result['reports'].append({'file': name, 'sha256': digest(path), 'bytes': path.stat().st_size})
        else: result['reports'].append({'file': name, 'status': 'missing'})
    with socket.socket() as sock:
        try: sock.bind((HOST, port)); checks['Requested port available'] = True
        except OSError: checks['Requested port available'] = False
    result['osmium_available'] = bool(shutil.which('osmium'))
    result['passed'] = all(checks.values())
    return result


class LocalAPI:
    def __init__(self, port):
        if not 1 <= port <= 65535: raise ValueError('Invalid port')
        self.base = f'http://{HOST}:{port}'
        self.opener = build_opener(ProxyHandler({}))

    def call(self, path, body=None, token=None):
        if not path.startswith('/') or path.startswith('//'): raise ValueError('Expected local API path')
        headers = {'Accept': 'application/json'}
        if body is not None:
            headers.update({'Content-Type': 'application/json', 'Origin': self.base, 'X-ADIP-Token': token or ''})
        request = Request(self.base + path, data=None if body is None else json.dumps(body).encode(), headers=headers)
        try:
            with self.opener.open(request, timeout=120) as response: return response.status, json.load(response)
        except HTTPError as exc:
            with exc: return exc.code, json.load(exc)


def verify(api, *, approval=None):
    checks = {}; report = {'schema': 'adip.release.verify.v1', 'scope': SCOPE, 'checks': checks,
                           'approval': None, 'generated_at': datetime.now(timezone.utc).isoformat()}
    def get(path):
        status, value = api.call(path)
        if status != 200: raise ValueError(f'{path} returned HTTP {status}')
        return value
    def check(label, ok):
        checks[label] = bool(ok)
    before = get('/state'); snapshot = before['snapshot']
    report['revision'] = before['initial_proof'].get('revision'); report['mode'] = before['initial_proof'].get('mode')
    report['initial_snapshot_sha256'] = canonical_hash(snapshot)
    check('Initial proof passed', bool(before['initial_proof']['checks']) and all(x['passed'] is True for x in before['initial_proof']['checks']))
    check('Session not blocked', not before['blocked'] and not snapshot['state'].get('audit_write_failed'))
    geometry = get('/city/geometry'); overview = get('/city/scene')
    check('OSM topology loaded', geometry['graph_source'] == 'osm_shared_node_ids' and geometry['topology']['largest_component_fraction'] >= .95)
    check('City and topology hashes agree', geometry['graph_sha256'] == overview['graph_sha256'])
    check('City healthy', overview['healthy'] is True)
    check('Overview has no fabricated playback', overview['playbacks'] == [])
    report['graph_sha256'] = geometry['graph_sha256']; report['topology'] = geometry['topology']
    building = get('/city/buildings?x=0&z=0&radius=2'); check('Building dataset available', building['available'] is True and building['dataset_count'] > 0)
    report['building_sha256'] = building.get('sha256'); report['buildings'] = building.get('dataset_count')
    research = get('/research/summary'); report['research_reports'] = [{'file': r['file'], 'status': r['status']} for r in research['reports']]
    check('Research summary served', isinstance(research['reports'], list))
    latest = {d['incident_id']: d for d in snapshot['decisions']['decisions']}
    incidents = snapshot['incidents']['incidents']; resources = snapshot['resources']['resources']
    eligible = []
    for i in incidents:
        d = latest.get(i['incident_id'], {})
        if d.get('state') == 'HOLD_FOR_HUMAN' and i['validation_status'] == 'valid' and i['lifecycle'] != 'resolved' and not i.get('assigned_resource_ids') and not d.get('assigned_resource_ids') and any(r['status'] == 'available' and r['type'] in d.get('recommended_resources', []) for r in resources):
            eligible.append({'incident_id': i['incident_id'], 'decision_id': d['decision_id'], 'incident_type': i['incident_type'], 'priority': d.get('priority')})
    report['eligible_held_incidents'] = eligible
    target = next((e for e in eligible if approval and e['incident_id'] == approval['incident_id']), None)
    probe = target or next(iter(eligible), None)
    if probe:
        query = urlencode({'incident_id': probe['incident_id']})
        route = get('/route-plan?' + query); city = get('/city/scene?' + query)
        check('Held incident cannot animate', city['playbacks'] == [])
        check('Route and city use same graph', route['graph_sha256'] == city['graph_sha256'] == geometry['graph_sha256'])
        check('Route and city plan agree', route == city['selected'])
        report['probe_incident'] = probe['incident_id']
    check('Read-only snapshot unchanged', get('/state')['snapshot'] == snapshot)
    if approval:
        check('Explicitly selected held incident eligible', target is not None)
        if all(checks.values()):
            preview = get('/preview/' + target['decision_id'])
            check('High-risk review required', preview['impact']['tier'] == 'HIGH' and preview['impact']['requires_ack'] is True and preview['impact']['requires_context_code'] is True)
            check('Preview still matches selected decision', preview['decision']['decision_id'] == target['decision_id'] and preview['incident']['incident_id'] == target['incident_id'])
            if preview.get('allocation'):
                allocation = preview['allocation']
                check('Reviewed allocation uses verified road graph', allocation['graph_sha256'] == geometry['graph_sha256'] == route['graph_sha256'])
                check('Reviewed allocation matches route optimizer', allocation['selected_resource_id'] == route['best_preview'])
            check('No concurrent change before approval', get('/state')['snapshot'] == snapshot)
        if all(checks.values()):
            payload = {'decision_id': target['decision_id'], 'operator': approval['operator'], 'reason': approval['reason'], 'context': 'OTHER', 'confirmed': False}
            if preview.get('allocation'):
                payload['selection_sha256'] = preview['allocation']['selection_sha256']
            status, _ = api.call('/approve', payload, before['token'])
            check('Unconfirmed assignment rejected without mutation', status == 422 and get('/state')['snapshot'] == snapshot)
            if all(checks.values()):
                payload['confirmed'] = True
                status, result = api.call('/approve', payload, before['token'])
                report['approval'] = {'incident_id': target['incident_id'], 'http_status': status, 'result': result}
                check('Confirmed assignment and audit checks passed', status == 200 and bool(result.get('checks')) and all(result['checks'].values()))
                if status == 200:
                    after = get('/state'); city = get('/city/scene?' + query); route = get('/route-plan?' + query)
                    new = next(d for d in reversed(after['snapshot']['decisions']['decisions']) if d['incident_id'] == target['incident_id'])
                    rows = {r['resource_id']: r['route'] for r in route['existing_assignments']}
                    playback = city['playbacks']; expected = set(new.get('assigned_resource_ids', []))
                    check('Authorized playback matches actual assigned units', bool(expected) and {r['resource_id'] for r in playback} == expected and all(r['decision_id'] == new['decision_id'] and r['route'] == rows.get(r['resource_id']) and r['route']['status'] == 'ok' for r in playback))
                    check('Approved decision is immutable successor', new['decision_id'] != target['decision_id'] and preview['decision'] in after['snapshot']['decisions']['decisions'])
                    check('Playback reads preserve approved state', get('/state')['snapshot'] == after['snapshot'])
                    report['authorized_playbacks'] = [{'resource_id': r['resource_id'], 'decision_id': r['decision_id'], 'path_vertices': len(r['route']['path']),
                                                        'road_km': r['route'].get('road_km'),
                                                        'road_motion_demonstrated': len(r['route']['path']) >= 2 and (r['route'].get('road_km') or 0) > 0} for r in playback]
                    report['final_snapshot_sha256'] = canonical_hash(after['snapshot'])
    report['road_motion_demonstrated'] = any(r['road_motion_demonstrated'] for r in report.get('authorized_playbacks', []))
    report['passed'] = all(checks.values()); report['browser_verified'] = False
    return report


def main(action):
    p = argparse.ArgumentParser(description=__doc__); p.add_argument('--port', type=int, default=PORT); p.add_argument('--output', type=Path)
    if action == 'doctor': p.add_argument('--mode', choices=['mock','live'], default='mock')
    else:
        p.add_argument('--approve-incident'); p.add_argument('--operator'); p.add_argument('--reason'); p.add_argument('--confirm-simulation', action='store_true')
    a = p.parse_args()
    if not 1 <= a.port <= 65535: p.error('Invalid port')
    if a.output and a.output.exists(): p.error('Output exists; choose a new report filename')
    if action == 'verify' and any((a.approve_incident, a.operator, a.reason, a.confirm_simulation)):
        if not (a.approve_incident and a.operator and a.operator.strip() and a.reason and a.reason.strip() and a.confirm_simulation and a.output):
            p.error('Approval requires --approve-incident, --operator, --reason, --confirm-simulation and a new --output')
        approval = {'incident_id': a.approve_incident, 'operator': a.operator, 'reason': a.reason}
    else: approval = None
    try:
        if action == 'doctor': report = doctor(a.port, a.mode)
        else: report = verify(LocalAPI(a.port), approval=approval)
        if a.output:
            a.output.parent.mkdir(parents=True, exist_ok=True)
            with a.output.open('x') as f: json.dump(report, f, indent=2, allow_nan=False)
        print(json.dumps(report, indent=2, allow_nan=False)); return 0 if report['passed'] else 1
    except (OSError, ValueError, TypeError, KeyError) as exc:
        p.exit(1, f'ADIP {action}: {exc}. If approval was requested, inspect the dashboard before retrying.\n')
