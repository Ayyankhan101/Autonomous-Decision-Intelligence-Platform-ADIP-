"""Explicit operator-reviewed resource allocation in an isolated simulator only."""
import json


def review(client, report, *, ask=input, say=print):
    before=report['snapshot']; decisions=before['decisions']['decisions']
    latest={d['incident_id']:d for d in decisions}
    incidents={i['incident_id']:i for i in before['incidents']['incidents']}
    choices={d['decision_id']:d for d in latest.values() if d['state']=='HOLD_FOR_HUMAN' and d['recommended_resources'] and incidents[d['incident_id']]['validation_status']=='valid' and incidents[d['incident_id']]['lifecycle']!='resolved'}
    say('SIMULATION ONLY — operator review does not authorize real dispatch.')
    if not choices: return {'status':'not_available','checks':[]}
    for did,d in choices.items():
        say(f"{did}: {d['incident_id']} {incidents[d['incident_id']]['incident_type']} {d['priority']} | recommended {', '.join(d['recommended_resources'])}")
    did=ask('Decision ID to review (Enter to skip): ').strip()
    if not did:return {'status':'skipped','checks':[]}
    while did not in choices:
        say('Enter only a decision ID from the list, or Enter to skip.')
        did=ask('Decision ID to review (Enter to skip): ').strip()
        if not did:return {'status':'skipped','checks':[]}
    d=choices[did];say(json.dumps({'incident':incidents[d['incident_id']], 'decision':d,'raw_reports':[x for x in report['raw_events'] if x.get('incident_id')==d['incident_id']]},indent=2))
    payload={'decision_id':did,'override_type':'ASSIGN_RESOURCES'}
    p=client.post('/api/overrides/impact',json=payload);p.raise_for_status();preview=p.json();say(json.dumps(preview,indent=2))
    if preview.get('tier') not in ('LOW','HIGH') or preview.get('requires_break_glass'):
        return {'status':'requires_additional_review','preview':preview,'checks':[]}
    if not any(r['type'] in d['recommended_resources'] and r['status']=='available' for r in before['resources']['resources']):
        return {'status':'no_available_resource','preview':preview,'checks':[]}
    operator=ask('Operator ID: ').strip();reason=ask('Reason for simulated assignment after reviewing evidence: ').strip()
    if not operator or not reason or ask('Type ASSIGN SIMULATION to confirm (anything else cancels): ').strip()!='ASSIGN SIMULATION':
        return {'status':'cancelled','preview':preview,'checks':[]}
    payload.update(operator_id=operator,reason=reason,reason_code='EXTERNAL_CONTEXT')
    if preview.get('tier')=='HIGH':
        payload.update(impact_ack=True,context_code='OTHER')
    response=client.post('/api/overrides',json=payload);response.raise_for_status();result=response.json()
    rr=client.get('/api/dashboard?audit_limit=1000');rr.raise_for_status();after=rr.json()
    vr=client.get('/api/audit/verify');vr.raise_for_status();verification=vr.json()
    new=next((x for x in after['decisions']['decisions'] if x['decision_id']==result['decision_id']),{})
    assigned=set(new.get('assigned_resource_ids',[]));resources={x['resource_id']:x for x in after['resources']['resources']}
    linked=next((x for x in after['incidents']['incidents'] if x['incident_id']==d['incident_id']),{})
    entries=after['audit']['entries'];checks=[]
    def ck(name,passed):checks.append({'name':name,'passed':bool(passed)})
    ck('Original decision preserved',d in after['decisions']['decisions'])
    ck('New immutable override recorded',new.get('state')=='OVERRIDE_ACTIVE' and new.get('decision_id')!=did)
    ck('Simulated resource assigned',bool(assigned) and all(resources.get(r,{}).get('assigned_incident_id')==d['incident_id'] and resources[r]['status'] in ('assigned','busy') for r in assigned))
    ck('Incident resource IDs match',bool(assigned) and assigned==set(linked.get('assigned_resource_ids',[])))
    ck('Operator action audited',any(e['action']=='OVERRIDE_APPLIED' and e.get('decision_id')==did and e.get('actor')==operator and e.get('reason')==reason for e in entries))
    ck('Audit integrity after review',verification.get('ok') is True and not after['state'].get('audit_write_failed'))
    ck('Incident lifecycle reflects assignment',linked.get('lifecycle') in ('resource_assigned','active'))
    return {'status':'completed','original_decision_id':did,'preview':preview,'result':result,'checks':checks,'snapshot':after,'audit_verification':verification,'limitations':'Explicit operator input in isolated simulation. No GPS, physical dispatch, or independent model correctness.'}
