"""Application service for isolated JevCity simulation; never connects to dispatch."""
from __future__ import annotations
import copy
import json
import threading
from datetime import datetime, timezone
from pathlib import Path

from fastapi import HTTPException


def read(client, path, body=None):
    response = client.get(path) if body is None else client.post(path, json=body)
    if response.status_code >= 400:
        raise HTTPException(response.status_code, response.json().get('detail', 'Engine request failed'))
    return response.json()


def latest(snapshot):
    return {d['incident_id']: d for d in snapshot['decisions']['decisions']}


def candidate(snapshot, did):
    incident_by_id = {i['incident_id']: i for i in snapshot['incidents']['incidents']}
    for d in latest(snapshot).values():
        if d['decision_id'] != did:
            continue
        i = incident_by_id[d['incident_id']]
        if (d['state'] != 'HOLD_FOR_HUMAN' or i['validation_status'] != 'valid'
                or i['lifecycle'] == 'resolved' or d.get('assigned_resource_ids')):
            break
        if not any(r['status'] == 'available' and r['type'] in d.get('recommended_resources', [])
                   for r in snapshot['resources']['resources']):
            raise HTTPException(409, 'No recommended simulated resource available')
        return d, i
    raise HTTPException(409, 'Decision is not a current eligible held incident')


class Workbench:
    def __init__(self, client, engine, report, output):
        self.client, self.engine, self.report, self.output = client, engine, report, Path(output)
        self.lock = threading.RLock()
        self.reviews = []
        self.initial = copy.deepcopy(report['snapshot'])
        self.snapshot = self.initial
        self.path = self.output / ('v4-session-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ') + '.json')
        self.save()

    def save(self):
        self.output.mkdir(parents=True, exist_ok=True)
        temp = self.path.with_suffix('.tmp')
        temp.write_text(json.dumps(self.evidence(), indent=2, allow_nan=False))
        temp.replace(self.path)

    def evidence(self):
        return {'schema':'adip.workbench.v4','initial_proof':self.report,'snapshot':self.snapshot,
                'reviews':self.reviews,'scope':'isolated simulated resources; no live dispatch or GPS'}

    def current(self):
        return read(self.client, '/api/dashboard?audit_limit=1000')

    def preview(self, did):
        with self.lock:
            before = self.current()
            d, i = candidate(before, did)
            impact = read(self.client, '/api/overrides/impact', {'decision_id':did,'override_type':'ASSIGN_RESOURCES'})
            if impact.get('tier') != 'HIGH' or not impact.get('requires_ack') or not impact.get('requires_context_code'):
                raise HTTPException(409, 'Assignment risk patch not active; review disabled')
            return {'decision':d,'incident':i,'impact':impact,'raw_reports':[r for r in self.report['raw_events'] if r.get('incident_id') == i['incident_id']]}

    def assign(self, did, operator, reason, context, confirmed):
        if not confirmed or not operator.strip() or not reason.strip():
            raise HTTPException(422, 'Explicit confirmation, operator and reason required')
        if not all(c['passed'] for c in self.report['checks']):
            raise HTTPException(409, 'Initial proof failed; assignment disabled')
        with self.lock:
            preview = self.preview(did)
            before = self.current()
            if before['state'].get('audit_write_failed') or not read(self.client, '/api/audit/verify').get('ok'):
                raise HTTPException(409, 'Audit unhealthy; assignment disabled')
            result = read(self.client, '/api/overrides', {'decision_id':did,'override_type':'ASSIGN_RESOURCES',
                'operator_id':operator.strip(),'reason':reason.strip(),'reason_code':'EXTERNAL_CONTEXT',
                'impact_ack':True,'context_code':context})
            after = self.current()
            self.snapshot = after
            verification = read(self.client, '/api/audit/verify')
            d = preview['decision']; new = latest(after).get(d['incident_id'], {})
            assigned = set(new.get('assigned_resource_ids', []))
            resources = {r['resource_id']:r for r in after['resources']['resources']}
            linked = next(i for i in after['incidents']['incidents'] if i['incident_id']==d['incident_id'])
            checks = {
                'Original decision preserved':d in after['decisions']['decisions'],
                'New immutable override':new.get('state')=='OVERRIDE_ACTIVE' and new.get('decision_id')==result['decision_id'] and result['decision_id']!=did,
                'Resources linked':bool(assigned) and all(resources.get(r,{}).get('assigned_incident_id')==d['incident_id'] and resources[r]['status'] in ('assigned','busy') for r in assigned),
                'Incident lifecycle and assignment agree':bool(assigned) and assigned==set(linked['assigned_resource_ids']) and linked['lifecycle'] in ('resource_assigned','active'),
                'HIGH-risk operator action audited':any(e['action']=='OVERRIDE_APPLIED' and e.get('decision_id')==did and e.get('actor')==operator.strip() and e.get('reason')==reason.strip() and e.get('impact_tier')=='HIGH' for e in after['audit']['entries']),
                'Audit chain intact':verification.get('ok') is True and not after['state'].get('audit_write_failed'),
                'No duplicated unit assignments':len([r for x in after['incidents']['incidents'] for r in x['assigned_resource_ids']])==len({r for x in after['incidents']['incidents'] for r in x['assigned_resource_ids']})
            }
            record={'preview':preview,'result':result,'checks':checks,'before_decisions':before['state']['decision_count'],'after_decisions':after['state']['decision_count'],'audit_verification':verification}
            self.reviews.append(record); self.save()
            return record
