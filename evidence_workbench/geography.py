"""Derive a clearly synthetic Peshawar replay, retaining original evidence."""
import hashlib
import json
from pathlib import Path

RECORDING = 'sim-session-peshawar-v5.jsonl'
CENTROIDS = {'central':(34.007,71.575),'north':(34.036,71.565),'south':(33.979,71.565),'east':(34.010,71.640),'west':(34.015,71.495)}

def prepare_recording(root):
    directory = Path(root)/'datasets/jevcity'
    original = directory/'sim-session-v1.jsonl'
    source = original.read_bytes()
    rows = [json.loads(line) for line in source.splitlines() if line.strip()]
    seen = set()
    for row in rows:
        if row['event_id'] in seen or not row['quality_hints']['is_synthetic']:
            raise ValueError('Expected unique synthetic source events')
        seen.add(row['event_id'])
        row['event_id'] = 'replay-v5-'+row['event_id']
        row['location']['lat'],row['location']['lon'] = CENTROIDS[row['location']['zone']]
    target = directory/RECORDING
    derived = ''.join(json.dumps(row,separators=(',',':'),sort_keys=True)+'\n' for row in rows).encode()
    if target.exists() and target.read_bytes()!=derived:
        raise ValueError('Existing derived recording differs; refusing to overwrite')
    if not target.exists():
        target.write_bytes(derived)
    return {'source_kind':'derived_seeded_simulator','source_file':original.name,'source_sha256':hashlib.sha256(source).hexdigest(),'derived_file':target.name,'derived_sha256':hashlib.sha256(derived).hexdigest(),'reports':len(rows),'transform':'Zone centroids from repository EventGenerator; replay-v5 prefix prevents generated event ID collisions. No real incident locations.'}
