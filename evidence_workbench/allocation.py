"""Opt-in, human-reviewed primary-resource selection over simulated OSM costs.
No automatic dispatch, live traffic, real vehicle positions or navigation.
"""
from __future__ import annotations
import hashlib
import json
import math
from .routing import PRIMARY, plan
from .invariants import validate_approval_inventory

MODE = 'route_aware_manual_v1'


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def selection(snapshot, did, graph):
    validate_approval_inventory(snapshot)
    if graph.source_kind != 'osm_shared_node_ids':
        raise ValueError('Route-aware approval requires OSM shared-node topology')
    decisions = {d['incident_id']: d for d in snapshot['decisions']['decisions']}
    d = next((d for d in decisions.values() if d['decision_id'] == did), None)
    if d is None:
        raise ValueError('Decision is no longer current')
    i = next((i for i in snapshot['incidents']['incidents'] if i['incident_id'] == d['incident_id']), None)
    if (not i or d['state'] != 'HOLD_FOR_HUMAN' or d.get('priority') not in ('MEDIUM','HIGH','CRITICAL')
        or d.get('policy_position') != 'RESPONSE_TIME' or snapshot['state'].get('policy_position') != 'RESPONSE_TIME'
        or i.get('validation_status') != 'valid' or i.get('lifecycle') == 'resolved'
        or i.get('assigned_resource_ids') or d.get('assigned_resource_ids')):
        raise ValueError('Route-aware approval requires a current eligible held response-time incident')
    required = PRIMARY.get(i.get('incident_type'))
    if not required or d.get('recommended_resources') != [required]:
        raise ValueError('Route-aware approval supports exactly one compatible primary resource')
    fleet = snapshot['resources']['resources']
    if len({r['resource_id'] for r in fleet}) != len(fleet):
        raise ValueError('Duplicate fleet IDs')
    if any(r.get('assigned_incident_id') == i['incident_id'] or (r.get('status') == 'available' and r.get('assigned_incident_id') is not None) for r in fleet):
        raise ValueError('Inconsistent resource links')
    p = plan(snapshot, i['incident_id'], graph)
    rows = [{ 'resource_id': r['resource_id'], 'zone':r['zone'], 'location_source':r['location_source'],
              'status':r['route']['status'], 'estimated_minutes':r['route'].get('estimated_minutes'),
              'road_km':r['route'].get('road_km'), 'path_vertices':len(r['route'].get('path', []))}
            for r in p['candidates']]
    reachable = [r for r in rows if r['status']=='ok' and isinstance(r['estimated_minutes'], (int,float)) and math.isfinite(r['estimated_minutes']) and r['estimated_minutes'] >= 0]
    if not reachable:
        raise ValueError('No compatible reachable resource; no assignment made')
    chosen = min(reachable, key=lambda r:(r['estimated_minutes'],r['resource_id']))
    baseline = min(rows,key=lambda r:r['resource_id'])
    baseline_minutes = baseline['estimated_minutes'] if baseline['status']=='ok' else None
    result = {'mode':MODE,'decision_id':did,'incident_id':i['incident_id'], 'graph_sha256':graph.source_hash,
              'objective':'minimum estimated minutes; tie by resource ID','congestion':1.0,'closed_way_ids':[],
              'target_source':p['target_source'],'resource_type':required,'selected_resource_id':chosen['resource_id'],
              'selected_minutes':chosen['estimated_minutes'],'baseline_resource_id':baseline['resource_id'],
              'baseline_minutes':baseline_minutes,'estimated_savings_minutes':None if baseline_minutes is None else baseline_minutes-chosen['estimated_minutes'],
              'candidates':rows,'scope':'Synthetic simulation; assumed travel costs, not field ETA. Zero-distance routes may be valid.'}
    # Include the actual decision, incident and candidate fleet state, not just the winning ID.
    result['selection_sha256'] = digest({'selection':result,'incident':i,'decision':d,'fleet':sorted(fleet,key=lambda r:r['resource_id'])})
    result['audit_suffix'] = f" | {MODE}: {chosen['resource_id']} instead of {baseline['resource_id']}; estimated {chosen['estimated_minutes']:.6f} min; graph={graph.source_hash}; selection={result['selection_sha256']}"
    return result


class RouteAllocator:
    def __init__(self, graph):
        self.graph = graph
        self.expected = None

    def preview(self, snapshot, did):
        return selection(snapshot, did, self.graph)

    def __call__(self, engine, record):
        # Called by apply_override under its existing serialized API lock.
        # Never trust the client-supplied ID or a previous ranking.
        if not self.expected:
            raise ValueError('Route-aware approval requires reviewed selection')
        snapshot = {'state':{'policy_position':engine.policy_position.value},
                    'incidents':{'incidents':[i.model_dump(mode='json') for i in engine.simulation.incidents.values()]},
                    'decisions':{'decisions':[d.model_dump(mode='json') for d in engine.decision_history]},
                    'resources':{'resources':[r.model_dump(mode='json') for r in engine.simulation.pool.all()]}}
        result = self.preview(snapshot, record.decision_id)
        if result['selection_sha256'] != self.expected:
            raise ValueError('Reviewed route selection changed; reopen review')
        return result
