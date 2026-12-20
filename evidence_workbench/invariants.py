"""Read-only identity and resource-claim checks for approval boundaries."""


def validate_approval_inventory(snapshot):
    incidents = snapshot['incidents']['incidents']
    history = snapshot['decisions']['decisions']
    fleet = snapshot['resources']['resources']
    for rows, field in ((incidents, 'incident_id'), (history, 'decision_id'),
                        (fleet, 'resource_id')):
        ids = [row[field] for row in rows]
        if len(set(ids)) != len(ids):
            raise ValueError(f'Duplicate {field} in approval inventory')
    incident_ids = {i['incident_id'] for i in incidents}
    if any(d['incident_id'] not in incident_ids for d in history):
        raise ValueError('Decision refers to an unknown incident')
    claimed = set()
    for incident in incidents:
        if incident.get('lifecycle') == 'resolved':
            continue
        for rid in incident.get('assigned_resource_ids', []):
            if rid in claimed:
                raise ValueError('Duplicate active resource claim')
            claimed.add(rid)
    if any(r['resource_id'] in claimed and r.get('status') == 'available'
           for r in fleet):
        raise ValueError('Available resource already claimed by an active incident')
