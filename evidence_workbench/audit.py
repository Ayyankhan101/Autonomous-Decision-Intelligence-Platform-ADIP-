"""Read-only release audit. No resource reservations, approvals or state changes."""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from time import perf_counter
from urllib.parse import urlencode

from .config import PORT, ROOT
from .release import LocalAPI, canonical_hash, revision


def meaningful(route):
    """Require a nonzero road segment, not just an estimated connector."""
    return (route.get('status') == 'ok' and len(route.get('path', [])) >= 2
            and (route.get('road_km') or 0) > 0)


def inventory_issues(snapshot):
    issues = []
    incidents = snapshot['incidents']['incidents']
    fleet = snapshot['resources']['resources']
    latest = {d['incident_id']: d for d in snapshot['decisions']['decisions']}
    if len({i['incident_id'] for i in incidents}) != len(incidents):
        issues.append('Duplicate incident IDs')
    if len({r['resource_id'] for r in fleet}) != len(fleet):
        issues.append('Duplicate resource IDs')
    history = snapshot['decisions']['decisions']
    if len({d['decision_id'] for d in history}) != len(history):
        issues.append('Duplicate decision IDs')
    active = {i['incident_id']: i for i in incidents if i.get('lifecycle') != 'resolved'}
    claimed = {}
    for iid, i in active.items():
        ids = i.get('assigned_resource_ids', [])
        if len(set(ids)) != len(ids): issues.append(f'{iid}: repeated assigned unit')
        for rid in ids:
            if rid in claimed: issues.append(f'{rid}: multiple incident claims')
            claimed[rid] = iid
        d = latest.get(iid, {})
        if set(ids) != set(d.get('assigned_resource_ids', [])):
            issues.append(f'{iid}: incident/latest-decision assignment mismatch')
    by_id = {r['resource_id']: r for r in fleet}
    for rid, iid in claimed.items():
        r = by_id.get(rid, {})
        if r.get('assigned_incident_id') != iid or r.get('status') not in ('assigned', 'busy'):
            issues.append(f'{rid}: incident/fleet assignment mismatch')
    for r in fleet:
        rid, iid = r['resource_id'], r.get('assigned_incident_id')
        if iid is not None and (claimed.get(rid) != iid or r.get('status') not in ('assigned', 'busy')):
            issues.append(f'{rid}: unexpected fleet assignment link')
    return issues


def audit(api, require_road_motion=False):
    calls = []
    def get(path):
        start = perf_counter()
        status, result = api.call(path)
        calls.append({'endpoint': path, 'status': status, 'roundtrip_ms': round((perf_counter()-start)*1000, 2)})
        if status != 200: raise ValueError(f'{path} returned HTTP {status}')
        return result

    before = get('/state'); snapshot = before['snapshot']
    geometry = get('/city/geometry'); overview = get('/city/scene')
    issues = inventory_issues(snapshot)
    latest = {d['incident_id']: d for d in snapshot['decisions']['decisions']}
    fleet = snapshot['resources']['resources']
    checks = {'Initial proof passed': bool(before['initial_proof']['checks']) and all(c['passed'] is True for c in before['initial_proof']['checks']),
              'Session healthy': not before['blocked'] and not snapshot['state'].get('audit_write_failed') and overview['healthy'] is True,
              'Fleet and decision links consistent': not issues,
              'OSM topology available': geometry['graph_source'] == 'osm_shared_node_ids' and geometry['topology']['largest_component_fraction'] >= .95,
              'Overview has no playback': overview['playbacks'] == [],
              'Every incident uses the same graph and route plan': True,
              'No playback for unapproved incidents': True,
              'Authorized playback matches all assigned units': True}
    route_aware = before.get('allocation_mode') == 'route_aware_manual_v1'
    assignments, proposals, eligible_motion, route_rows = [], [], [], []
    for i in snapshot['incidents']['incidents']:
        iid = i['incident_id']; d = latest.get(iid, {}); q = urlencode({'incident_id': iid})
        route = get('/route-plan?' + q); city = get('/city/scene?' + q)
        checks['Every incident uses the same graph and route plan'] &= (route == city['selected'] and route['graph_sha256'] == city['graph_sha256'] == geometry['graph_sha256'])
        state = d.get('state'); playbacks = city['playbacks']; ids = set(d.get('assigned_resource_ids', []))
        authorized = state in ('AUTO_APPROVED','OVERRIDE_ACTIVE') and i.get('validation_status') == 'valid' and i.get('lifecycle') in ('active','resource_assigned') and bool(ids)
        if not authorized: checks['No playback for unapproved incidents'] &= not playbacks
        if authorized:
            by_id = {r['resource_id']: r['route'] for r in route['existing_assignments']}
            checks['Authorized playback matches all assigned units'] &= ({r['resource_id'] for r in playbacks} == ids and all(r['decision_id'] == d['decision_id'] and r['route'] == by_id.get(r['resource_id']) for r in playbacks))
        for p in playbacks:
            r = p['route']
            assignments.append({'incident_id': iid, 'resource_id': p['resource_id'], 'decision_id': p['decision_id'], 'road_km': r.get('road_km'), 'connector_km': r.get('connector_km'), 'path_vertices': len(r.get('path', [])), 'road_motion_demonstrated': meaningful(r)})
        for c in route['candidates']:
            route_rows.append({'incident_id': iid, 'resource_id': c['resource_id'], 'status': c['route']['status'], 'location_source': c.get('location_source')})
        # Current override engine chooses first available ID for each recommended type.
        # Only suggest an unambiguous single-type case that the primary-route planner covers.
        types = d.get('recommended_resources', [])
        if state != 'HOLD_FOR_HUMAN' or ids or i.get('assigned_resource_ids') or i.get('lifecycle') == 'resolved' or i.get('validation_status') != 'valid' or d.get('priority') not in ('MEDIUM','HIGH','CRITICAL') or len(types) != 1 or types[0] != route.get('required_primary_type'):
            continue
        options = sorted((r for r in fleet if r['type'] == types[0] and r['status'] == 'available' and r.get('assigned_incident_id') is None), key=lambda r:r['resource_id'])
        if not options: continue
        first = options[0]
        if route_aware:
            if d.get('policy_position') != 'RESPONSE_TIME' or snapshot['state'].get('policy_position') != 'RESPONSE_TIME': continue
            if not route.get('best_preview'): continue
            first = next((r for r in options if r['resource_id'] == route['best_preview']), None)
            if first is None: continue
        candidate = next((c for c in route['candidates'] if c['resource_id'] == first['resource_id']), None)
        if not candidate: continue
        r = candidate['route']; row = {'incident_id': iid, 'decision_id': d['decision_id'], 'priority': d['priority'], 'predicted_override_unit': first['resource_id'], 'unit_zone': first.get('zone'), 'incident_zone': i.get('zone'), 'location_source': candidate.get('location_source'), 'route_optimizer_best': route.get('best_preview'), 'road_km': r.get('road_km'), 'path_vertices': len(r.get('path', [])), 'nonzero_road_motion_expected': meaningful(r)}
        legacy = options[0]['resource_id']
        legacy_row = next((c for c in route['candidates'] if c['resource_id']==legacy), None)
        best_row = next((c for c in route['candidates'] if c['resource_id']==route.get('best_preview')), None)
        legacy_minutes = legacy_row['route'].get('estimated_minutes') if legacy_row and legacy_row['route']['status']=='ok' else None
        best_minutes = best_row['route'].get('estimated_minutes') if best_row and best_row['route']['status']=='ok' else None
        row.update(legacy_override_unit=legacy, legacy_estimated_minutes=legacy_minutes, optimizer_estimated_minutes=best_minutes,
                   estimated_savings_minutes=legacy_minutes-best_minutes if legacy_minutes is not None and best_minutes is not None else None)
        proposals.append(row)
        if meaningful(r): eligible_motion.append(row)
    checks['Read-only snapshot unchanged'] = get('/state')['snapshot'] == snapshot
    motion = any(r['road_motion_demonstrated'] for r in assignments)
    if require_road_motion: checks['At least one authorized nonzero road route'] = motion
    eligible_motion.sort(key=lambda r: (r['unit_zone'] == r['incident_zone'], {'CRITICAL':0,'HIGH':1,'MEDIUM':2}[r['priority']], -r['road_km'], r['incident_id']))
    comparable = [r for r in proposals if r['estimated_savings_minutes'] is not None]
    comparison = {'eligible_cases':len(proposals), 'comparable_cases':len(comparable), 'different_recommendations':sum(r['legacy_override_unit']!=r['route_optimizer_best'] for r in comparable), 'mean_estimated_savings_minutes':sum(r['estimated_savings_minutes'] for r in comparable)/len(comparable) if comparable else None, 'scope':'Read-only counterfactual from same fleet snapshot; not actual outcomes.'}
    return {'schema':'adip.release.audit.v1', 'scope':'Read-only simulated engineering audit; no GPS, real dispatch, field accuracy or browser verification.', 'generated_at':datetime.now(timezone.utc).isoformat(), 'local_checkout':revision(ROOT), 'server_start_revision':before['initial_proof'].get('revision'), 'snapshot_sha256':canonical_hash(snapshot), 'graph_sha256':geometry['graph_sha256'], 'checks':checks, 'passed':all(checks.values()), 'inventory_issues':issues, 'authorized_routes':assignments, 'road_motion_demonstrated':motion, 'browser_verified':False, 'route_candidates':len(route_rows), 'connected_candidates':sum(r['status']=='ok' for r in route_rows), 'synthetic_centroid_candidates':sum(r['location_source']=='synthetic_zone_centroid' for r in route_rows), 'override_preview_comparisons':proposals,'allocation_comparison':comparison, 'suggested_motion_test':eligible_motion[0] if eligible_motion and all(checks[k] for k in checks if k!='At least one authorized nonzero road route') else None, 'allocation_mode':before.get('allocation_mode','legacy'), 'allocation_note':('Opt-in reviewed primary selection ranks by assumed route cost; unsupported or stale selections are rejected.' if route_aware else 'Current operator override selects first available ID per recommended type; routing ranks but does not control allocation.')+' Suggested incident is conditional on unchanged fleet and policy. Review separately before approval.', 'timings':calls}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--port', type=int, default=PORT); p.add_argument('--output', type=Path, required=True)
    p.add_argument('--require-road-motion', action='store_true')
    a = p.parse_args()
    if not 1 <= a.port <= 65535: p.error('Invalid port')
    if a.output.exists(): p.error('Output exists; choose a new report filename')
    try:
        report = audit(LocalAPI(a.port), a.require_road_motion)
        a.output.parent.mkdir(parents=True, exist_ok=True)
        with a.output.open('x') as f: json.dump(report, f, indent=2, allow_nan=False)
        print(json.dumps({k:v for k,v in report.items() if k not in ('timings','override_preview_comparisons')}, indent=2, allow_nan=False))
        print(f'Report: {a.output}')
        return 0 if report['passed'] else 1
    except (OSError, ValueError, KeyError, TypeError) as exc:
        p.exit(1, f'ADIP audit: {exc}\n')


if __name__ == '__main__': raise SystemExit(main())
