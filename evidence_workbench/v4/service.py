"""Application service for isolated JevCity simulation; never connects to dispatch."""
from __future__ import annotations
import copy
import json
import threading
from datetime import datetime, timezone
from pathlib import Path

from fastapi import HTTPException
from evidence_workbench.invariants import validate_approval_inventory


def read(client, path, body=None):
    response = client.get(path) if body is None else client.post(path, json=body)
    if response.status_code >= 400:
        raise HTTPException(response.status_code, response.json().get('detail', 'Engine request failed'))
    return response.json()


def latest(snapshot):
    return {d['incident_id']: d for d in snapshot['decisions']['decisions']}


def candidate(snapshot, did):
    try:
        validate_approval_inventory(snapshot)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    incident_by_id = {i['incident_id']: i for i in snapshot['incidents']['incidents']}
    for d in latest(snapshot).values():
        if d['decision_id'] != did:
            continue
        i = incident_by_id[d['incident_id']]
        if (d['state'] != 'HOLD_FOR_HUMAN' or i['validation_status'] != 'valid'
                or i['lifecycle'] == 'resolved' or i.get('assigned_resource_ids')
                or d.get('assigned_resource_ids')
                or any(r.get('assigned_incident_id') == i['incident_id'] for r in snapshot['resources']['resources'])):
            break
        if any(r['status'] == 'available' and r.get('assigned_incident_id') is not None
               and r['type'] in d.get('recommended_resources', []) for r in snapshot['resources']['resources']):
            raise HTTPException(409, 'Inconsistent simulated resource availability')
        if not any(r['status'] == 'available' and r.get('assigned_incident_id') is None and r['type'] in d.get('recommended_resources', [])
                   for r in snapshot['resources']['resources']):
            raise HTTPException(409, 'No recommended simulated resource available')
        return d, i
    raise HTTPException(409, 'Decision is not a current eligible held incident')


class Workbench:
    def __init__(self, client, engine, report, output):
        self.client, self.engine, self.report, self.output = client, engine, report, Path(output)
        self.lock = threading.RLock()
        self.route_allocator = getattr(engine, 'override_route_selector', None)
        self.reviews = []
        self.experiments = []
        self.blocked = False
        self.initial = copy.deepcopy(report['snapshot'])
        self.snapshot = self.initial
        self.path = self.output / ('v5-session-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ') + '.json')
        self.save()

    def save(self):
        temp = self.path.with_suffix('.tmp')
        try:
            self.output.mkdir(parents=True, exist_ok=True)
            temp.write_text(json.dumps(self.evidence(), indent=2, allow_nan=False))
            temp.replace(self.path)
        except (OSError, ValueError, TypeError) as exc:
            # The in-memory engine may already have accepted an action. Never
            # claim rollback; block further actions and leave the last durable export intact.
            self.blocked = True
            raise HTTPException(503, 'Evidence export failed; session blocked. Inspect state before restarting.') from exc

    def evidence(self):
        # FastAPI serializes after the endpoint returns. Detach every mutable
        # field while holding the session lock so a later action cannot change
        # the evidence represented by this response.
        with self.lock:
            return copy.deepcopy({'schema':'adip.workbench.v5','initial_proof':self.report,'snapshot':self.snapshot,
                'reviews':self.reviews,'experiments':self.experiments,'blocked':self.blocked,'allocation_mode':'route_aware_manual_v1' if self.route_allocator else 'legacy','scope':'isolated simulated resources; no live dispatch or GPS'})

    def current(self):
        return read(self.client, '/api/dashboard?audit_limit=1000')

    def preview(self, did):
        with self.lock:
            return self._preview_from_snapshot(did, self.current())

    def _preview_from_snapshot(self, did, before):
        d, i = candidate(before, did)
        impact = read(self.client, '/api/overrides/impact', {'decision_id':did,'override_type':'ASSIGN_RESOURCES'})
        if impact.get('tier') != 'HIGH' or not impact.get('requires_ack') or not impact.get('requires_context_code'):
            raise HTTPException(409, 'Assignment risk patch not active; review disabled')
        result = {'decision':d,'incident':i,'impact':impact,'raw_reports':[r for r in self.raw_events() if r.get('incident_id') == i['incident_id']]}
        if self.route_allocator:
            try:
                result['allocation'] = self.route_allocator.preview(before,did)
            except ValueError as exc:
                raise HTTPException(409,str(exc)) from exc
        return result

    def assign(self, did, operator, reason, context, confirmed, selection_sha256=None):
        if confirmed is not True or not operator.strip() or not reason.strip():
            raise HTTPException(422, 'Explicit confirmation, operator and reason required')
        with self.lock:
            # Recheck after acquiring the same lock used by inject/sandbox. A
            # queued approval must not slip past a failed concurrent action.
            self._ready()
            reviewed_snapshot = self.current()
            preview = self._preview_from_snapshot(did, reviewed_snapshot)
            before = self._require_healthy_audit()
            # The impact request must not change the reviewed inventory. Compare
            # fresh engine data before any write, even in legacy allocation mode.
            if (any(before[k] != reviewed_snapshot[k] for k in ('incidents', 'decisions', 'resources'))
                    or before['state'].get('policy_position') != reviewed_snapshot['state'].get('policy_position')):
                raise HTTPException(409, 'Approval inventory changed; reopen review')
            allocation = preview.get('allocation')
            if allocation and selection_sha256 != allocation['selection_sha256']:
                raise HTTPException(409,'Route selection changed or missing; reopen review')
            if not allocation and selection_sha256 is not None:
                raise HTTPException(409,'Route-aware mode not active')
            if self.route_allocator:
                self.route_allocator.expected = selection_sha256
            try:
                result = self._mutate('/api/overrides', {'decision_id':did,'override_type':'ASSIGN_RESOURCES',
                    'operator_id':operator.strip(),'reason':reason.strip(),'reason_code':'EXTERNAL_CONTEXT',
                    'impact_ack':True,'context_code':context})
            finally:
                if self.route_allocator:
                    self.route_allocator.expected = None
            self.blocked = True  # Latch until post-mutation verification completes.
            after = self._after_mutation()
            try:
                verification = read(self.client, '/api/audit/verify')
            except Exception:
                self.blocked = True
                raise
            d = preview['decision']; new = latest(after).get(d['incident_id'], {})
            assigned = set(new.get('assigned_resource_ids', []))
            resources = {r['resource_id']:r for r in after['resources']['resources']}
            linked = next(i for i in after['incidents']['incidents'] if i['incident_id']==d['incident_id'])
            checks = {
                'Original decision preserved':d in after['decisions']['decisions'],
                'New immutable override':new.get('state')=='OVERRIDE_ACTIVE' and new.get('decision_id')==result['decision_id'] and result['decision_id']!=did,
                'Resources linked':bool(assigned) and assigned=={r['resource_id'] for r in resources.values() if r.get('assigned_incident_id')==d['incident_id']} and all(resources.get(r,{}).get('assigned_incident_id')==d['incident_id'] and resources[r]['status'] in ('assigned','busy') for r in assigned),
                'Incident lifecycle and assignment agree':bool(assigned) and assigned==set(linked['assigned_resource_ids']) and len(assigned)==len(linked['assigned_resource_ids'])==len(new['assigned_resource_ids']) and linked['lifecycle'] in ('resource_assigned','active'),
                'HIGH-risk operator action audited':any(e['action']=='OVERRIDE_APPLIED' and e.get('decision_id')==did and e.get('actor')==operator.strip() and e.get('reason')==reason.strip()+(allocation['audit_suffix'] if allocation else '') and e.get('impact_tier')=='HIGH' for e in after['audit']['entries']),
                'Audit chain intact':verification.get('ok') is True and not after['state'].get('audit_write_failed'),
                'No duplicated unit assignments':len([r for x in after['incidents']['incidents'] for r in x['assigned_resource_ids']])==len({r for x in after['incidents']['incidents'] for r in x['assigned_resource_ids']})
            }
            if allocation:
                checks['Reviewed route selection assigned'] = assigned == {allocation['selected_resource_id']}
                checks['Route rationale preserved in successor'] = allocation['audit_suffix'].strip() in new.get('reasons', [])
            record={'preview':preview,'result':result,'checks':checks,'before_decisions':before['state']['decision_count'],'after_decisions':after['state']['decision_count'],'audit_verification':verification}
            self.reviews.append(record)
            self.blocked = not all(checks.values())
            self.save()
            return copy.deepcopy(record)


    def _mutate(self, path, payload):
        try:
            return read(self.client, path, payload)
        except HTTPException as exc:
            if exc.status_code >= 500:
                self.blocked = True
            raise
        except Exception:
            self.blocked = True
            raise

    def _after_mutation(self):
        try:
            self.snapshot = self.current()
            return self.snapshot
        except Exception:
            self.blocked = True
            raise

    def raw_events(self):
        if self.engine is None:
            return copy.deepcopy(self.report['raw_events'])
        return json.loads(json.dumps(self.engine.simulation.raw_events, default=str))

    def _ready(self):
        if self.blocked or not self.report['checks'] or not all(c['passed'] is True for c in self.report['checks']):
            self.blocked = True
            raise HTTPException(409, 'Verification failed; restart and inspect evidence')
        self._require_healthy_audit()

    def _require_healthy_audit(self):
        # Caller holds the session lock. A transient success after a failed
        # audit must not silently reopen this session for writes.
        try:
            verification = read(self.client, '/api/audit/verify')
            snapshot = self.current()
            healthy = (verification.get('ok') is True
                       and snapshot['state'].get('audit_write_failed') is False)
        except Exception as exc:
            self.blocked = True
            raise HTTPException(503, 'Audit verification unavailable; session blocked. Inspect evidence before restarting.') from exc
        if not healthy:
            self.blocked = True
            raise HTTPException(409, 'Audit unhealthy; session blocked. Inspect evidence before restarting.')
        return snapshot

    def inject(self, body):
        """New browser inputs use the same validated engine API as replay."""
        with self.lock:
            self._ready()
            before = self.current()
            if before['state']['incident_count'] >= 200:
                raise HTTPException(409, 'Session limit reached; export and restart')
            payload = dict(body, source_id=f'operator-sim-{before["state"]["incident_count"]+1}')
            result = self._mutate('/api/simulation/incident', payload)
            self.blocked = True
            after = self._after_mutation()
            ids = set(result.get('decision_ids', []))
            entries = {a.get('decision_id') for a in after['audit']['entries'] if a.get('action') == 'DECISION_EMITTED'}
            events = self.raw_events()
            event_ids = [e.get('event_id') for e in events]
            checks = {'New incident recorded': after['state']['incident_count'] == before['state']['incident_count'] + 1,
                      'New decision audited': bool(ids) and ids <= entries,
                      'Event identities unique': None not in event_ids and len(event_ids) == len(set(event_ids)),
                      'Audit intact': read(self.client, '/api/audit/verify').get('ok') is True and not after['state'].get('audit_write_failed')}
            record = {'kind':'incident','input':payload,'result':result,'checks':checks,
                      'raw_reports':[e for e in events if e.get('incident_id') == result.get('incident_id')]}
            self.experiments.append(record)
            self.blocked = not all(checks.values())
            self.save()
            return copy.deepcopy(record)

    def sandbox(self, scenario):
        with self.lock:
            self._ready()
            before = self.current()
            raw_before = self.raw_events()
            result = self._mutate('/api/what-if/run', {'scenario':scenario})
            self.blocked = True
            after = self._after_mutation()
            checks = {'Dashboard unchanged':before == after,
                      'Raw inputs unchanged':raw_before == self.raw_events(),
                      'Dry run only':result.get('dry_run') is True and result.get('audit_written') is False and result.get('live_state_mutated') is False,
                      'Audit intact':read(self.client, '/api/audit/verify').get('ok') is True and not after['state'].get('audit_write_failed')}
            record = {'kind':'sandbox','input':scenario,'result':result,'checks':checks}
            self.experiments.append(record)
            self.blocked = not all(checks.values())
            self.save()
            return copy.deepcopy(record)
