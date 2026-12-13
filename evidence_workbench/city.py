"""Read-only 3D simulation view; the policy and fleet are never mutated here."""
from functools import lru_cache
from pathlib import Path
from fastapi import HTTPException
from fastapi.responses import FileResponse
from .routing import load_graph, plan, point
from .config import ROAD_NAME, BUILDING_NAME

SCOPE = 'Simulated route playback only; no GPS, live traffic, actual arrival or dispatch.'

@lru_cache(maxsize=1)
def geometry(graph):
    lines = []
    major = []
    for a, edges in enumerate(graph.adj):
        for edge in edges:
            if a < edge.to:
                lines.extend((*graph.nodes[a], *graph.nodes[edge.to]))
                if edge.speed >= 30:
                    major.extend((*graph.nodes[a], *graph.nodes[edge.to]))
    return {'graph_sha256': graph.source_hash, 'graph_source': graph.source_kind,
            'topology': graph.topology(), 'segments': lines, 'major_segments': major,
            'attribution': 'OpenStreetMap contributors (ODbL)', 'scope': SCOPE}


def marker(record, fields):
    p, src = point(record)
    return {**{f: record.get(f) for f in fields}, 'point': p, 'location_source': src}


def scene(snapshot, graph, incident_id=None, congestion=1.0, blocked=False):
    incidents = snapshot['incidents']['incidents']
    resources = snapshot['resources']['resources']
    latest = {d['incident_id']: d for d in snapshot['decisions']['decisions']}
    markers = [dict(marker(i, ('incident_id','incident_type','zone','lifecycle','validation_status')),
                    decision_state=latest.get(i['incident_id'], {}).get('state'),
                    priority=latest.get(i['incident_id'], {}).get('priority')) for i in incidents]
    units = [marker(r, ('resource_id','type','status','assigned_incident_id','zone')) for r in resources]
    healthy = not (blocked or snapshot.get('state', {}).get('audit_write_failed'))
    result = {'scope': SCOPE, 'graph_sha256': graph.source_hash, 'incidents': markers,
              'resources': units, 'healthy': healthy, 'selected': None, 'playbacks': [], 'preview': None}
    if incident_id is None:
        return result
    selected = plan(snapshot, incident_id, graph, congestion)
    result['selected'] = selected
    i = next(i for i in incidents if i['incident_id'] == incident_id)
    decision = latest.get(incident_id, {})
    authorized_states = {'AUTO_APPROVED','OVERRIDE_ACTIVE'}
    if healthy and decision.get('state') in authorized_states and i.get('validation_status') == 'valid' and i.get('lifecycle') in {'active','resource_assigned'}:
        incident_ids = i.get('assigned_resource_ids', [])
        decision_ids = decision.get('assigned_resource_ids', [])
        fleet_ids = [r['resource_id'] for r in resources if r.get('assigned_incident_id') == incident_id]
        active_ids = [r['resource_id'] for r in selected['existing_assignments']]
        linked = set(incident_ids)
        # Do not animate the intersection of inconsistent records. The entire
        # assignment must agree, and no other incident may claim these units.
        consistent = (bool(linked) and linked == set(decision_ids) == set(fleet_ids) == set(active_ids)
                      and len(linked) == len(incident_ids) == len(decision_ids) == len(fleet_ids) == len(active_ids)
                      and not any(linked.intersection(other.get('assigned_resource_ids', []))
                                  for other in incidents if other['incident_id'] != incident_id))
        for row in selected['existing_assignments']:
            if consistent and row['resource_id'] in linked and row['route']['status'] == 'ok':
                result['playbacks'].append({'resource_id': row['resource_id'], 'type': row['type'],
                                            'decision_id': decision['decision_id'], 'route': row['route']})
    if healthy and selected['status'] == 'preview_only' and selected['best_preview']:
        result['preview'] = next(r for r in selected['candidates'] if r['resource_id'] == selected['best_preview'])
    return result


def mount_city(app, root, here):
    def graph():
        p = Path(root) / 'evidence_workbench/proof-output' / ROAD_NAME
        try:
            return load_graph(p)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            raise HTTPException(503, 'Validated OSM topology unavailable. Run road_network --inspect.') from exc

    @app.get('/city')
    def city_page():
        return FileResponse(here / 'city.html')

    @app.get('/city.js')
    def city_script():
        return FileResponse(here / 'city.js', media_type='application/javascript')

    @app.get('/city.css')
    def city_style():
        return FileResponse(here / 'city.css', media_type='text/css')

    @app.get('/city/geometry')
    def city_geometry():
        return geometry(graph())

    @app.get('/city/buildings')
    def city_buildings(x: float = 0, z: float = 0, radius: float = 2):
        from .buildings import window
        try:
            return window(Path(root) / 'evidence_workbench/proof-output' / BUILDING_NAME, x, z, radius)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            raise HTTPException(422, 'Building extract or window unavailable') from exc

    @app.get('/city/scene')
    def city_scene(incident_id: str | None = None, congestion: float = 1.0):
        service = app.state.service
        g = graph()
        with service.lock:
            try:
                return scene(service.current(), g, incident_id, congestion, service.blocked)
            except KeyError as exc:
                raise HTTPException(404, 'Unknown incident') from exc
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from exc
