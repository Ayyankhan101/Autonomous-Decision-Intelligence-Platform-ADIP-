"""Observed proof-run diagnostics, not model accuracy or production certification."""
from collections import Counter
from statistics import mean, median
import argparse
import json
from pathlib import Path


def analyze(report):
    ds = report['snapshot']['decisions']['decisions']
    valid = [d for d in ds if d['state'] != 'REJECTED_INPUT']
    scores = [d['laya']['answer_confidence_priority'] for d in valid if d.get('laya') and d['laya'].get('answer_confidence_priority') is not None]
    calls = [d['laya']['latency_ms'] for d in valid if d.get('laya') and d['laya'].get('latency_ms') is not None]
    trust = {}
    for d in ds:
        for source, score in (d.get('trust') or {}).get('source_scores', {}).items():
            trust.setdefault(source, []).append({'incident': d['incident_id'], 'score': score})
    return {'mode': report['mode'], 'source_kind': report['source_kind'], 'valid_decisions': len(valid),
            'states': dict(Counter(d['state'] for d in ds)), 'mean_priority_confidence': mean(scores) if scores else None,
            'below_existing_gate': sum(s < .5 for s in scores), 'confidence_count': len(scores),
            'review_suggested': sum((d.get('laya') or {}).get('suggested_needs_human_review') is True for d in valid),
            'rules': dict(Counter(r for d in ds for r in d.get('matched_rules', []))),
            'assigned_units': sum(r['status'] in ('assigned', 'busy') for r in report['snapshot']['resources']['resources']),
            'median_model_latency_ms': median(calls) if calls else None, 'max_model_latency_ms': max(calls) if calls else None,
            'trust_history': trust, 'confidence_by_incident': [{'incident':d['incident_id'], 'confidence':(d.get('laya') or {}).get('answer_confidence_priority'), 'priority':d['priority'], 'state':d['state']} for d in valid],
            'limitations': 'Synthetic incident replay. Confidence is not calibrated accuracy. Trust rate rule counts reports across incidents (3 per 120 seconds); investigate false positives in high-volume streams before any policy change.'}


def compare(a,b):
    for key in ('revision','seeds','source_kind'):
        if a[key]!=b[key]: raise ValueError(f'Incompatible proof reports: {key}')
    if a['dataset']['sha256']!=b['dataset']['sha256'] or a['raw_events']!=b['raw_events']:
        raise ValueError('Different event inputs; comparison not valid')
    return {'schema':'adip.mode_comparison.v1','runs':[analyze(a),analyze(b)],'limits':'Matched synthetic inputs, not accuracy labels. Mock outputs are not real model performance.'}

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('proof',type=Path);p.add_argument('--compare',type=Path);p.add_argument('--output',type=Path,default=Path(__file__).parent/'proof-output'/'diagnostics.json');a=p.parse_args()
    r=json.loads(a.proof.read_text()); result=compare(r,json.loads(a.compare.read_text())) if a.compare else analyze(r)
    a.output.parent.mkdir(parents=True,exist_ok=True);a.output.write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result,indent=2))
