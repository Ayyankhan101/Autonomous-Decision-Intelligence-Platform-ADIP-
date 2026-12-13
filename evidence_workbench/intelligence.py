"""Offline Laya evaluation. Never changes dispatch policy or production questions."""
from __future__ import annotations
import argparse
import csv
import hashlib
import json
import math
import os
import random
import statistics
import sys
from pathlib import Path

PRIORITY = ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')
RESOURCE = ('ambulance', 'fire_truck', 'police_unit', 'flood_response_unit', 'traffic_management_unit', 'none')
FIELDS = ('case_id', 'evidence_json', 'reviewer_id', 'priority', 'resource', 'human_review')
SPLITS = {'development': 12031, 'calibration': 22031, 'test': 32031}
TEMPERATURES = (.25, .5, .75, 1., 1.5, 2., 3., 5.)
ROOT = Path(__file__).resolve().parents[1]


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def save(path, value):
    with path.open('x') as f:
        json.dump(value, f, indent=2, allow_nan=False)
        f.write('\n')


def load(path):
    return json.loads(path.read_text())


def collect(folder, per_split):
    from fastapi.testclient import TestClient
    from jevcity.api.app import build_engine, create_app
    from jevcity.schemas import FeedMode, LayaMode
    os.environ.update(JEVCITY_AUDIT_PATH=':memory:', JEVCITY_FEED_MODE='mock', JEVCITY_RATE_LIMIT='0')
    headers = {'Authorization': 'Bearer '+os.environ['ADIP_API_TOKEN']} if os.environ.get('ADIP_API_TOKEN') else {}
    cases = []
    for split, seed in SPLITS.items():
        rng = random.Random(seed)
        for batch in range(0, per_split, 12):
            engine = build_engine(mode=LayaMode.MOCK, audit_path=':memory:', feed_mode=FeedMode.MOCK)
            with TestClient(create_app(engine), headers=headers) as client:
                def post(path, data):
                    r = client.post(path, json=data); r.raise_for_status(); return r.json()
                post('/api/simulation/start', {'session_seed': seed+batch, 'scenario_seed': 7})
                captured = []
                original = engine.adapter.ask
                def capture(state):
                    captured.append(state.model_dump(mode='json'))
                    return original(state)
                engine.adapter.ask = capture
                for n in range(batch, min(batch+12, per_split)):
                    # Stratify type and severity; only scenario attributes, never answer labels.
                    kind = ('accident', 'fire', 'flood', 'traffic_spike')[n % 4]
                    severity = ('minor', 'moderate', 'severe')[(n//4) % 3]
                    captured.clear()
                    result = post('/api/simulation/incident', {'incident_type':kind,'zone':rng.choice(['north','south','east','west','central']), 'severity':severity,'source_id':f'research-{seed}-{n}','multi_report':n%5==0})
                    if len(captured)!=1: raise RuntimeError(f'Expected one advisory state, got {len(captured)}')
                    state = captured[0]
                    reports = [r for r in engine.simulation.raw_events if r.get('incident_id')==result['incident_id']]
                    if not reports or not all(r.get('quality_hints',{}).get('is_synthetic') is True for r in reports):
                        raise RuntimeError('Expected synthetic reports')
                    evidence = {'raw_reports':reports, 'available_ambulances':state['available_ambulances'], 'active_competing_incidents':state['active_competing_incidents'], 'scope':'synthetic exercise, not real dispatch'}
                    case_id = digest([seed,n,evidence])[:20]
                    cases.append({'case_id':case_id,'split':split,'session_seed':seed+batch,'state':state,'evidence':evidence})
                audit=client.get('/api/audit/verify'); audit.raise_for_status()
                if not audit.json()['ok']: raise RuntimeError('Collection audit failed')
    folder.mkdir(parents=True, exist_ok=False)
    save(folder/'cases.json', {'schema':'adip.intelligence.cases.v1','source':'synthetic mock-policy rollout; exact captured Laya input, not live-policy rollout','cases_sha256':digest(cases),'cases':cases})
    order=list(cases); random.Random(7741).shuffle(order)
    for name in ('reviewer-a.csv','reviewer-b.csv'):
        with (folder/name).open('x',newline='') as f:
            writer=csv.DictWriter(f,fieldnames=FIELDS);writer.writeheader()
            for c in order: writer.writerow({'case_id':c['case_id'],'evidence_json':json.dumps(c['evidence'],sort_keys=True,ensure_ascii=False)})
    print(f'Collected {len(cases)} cases. Give each reviewer their own CSV, without cases.json or model outputs.')


def read_cases(folder):
    data=load(folder/'cases.json'); cases=data['cases']
    if data['cases_sha256']!=digest(cases) or len({c['case_id'] for c in cases})!=len(cases): raise ValueError('Case integrity failure')
    seeds={s:{c['session_seed'] for c in cases if c['split']==s} for s in SPLITS}
    if any(not s for s in seeds.values()) or any(seeds[a]&seeds[b] for a in seeds for b in seeds if a!=b): raise ValueError('Session split overlap or empty split')
    return data


def read_review(path, cases):
    expected={c['case_id']:c for c in cases}; out={}; reviewers=set()
    with path.open(newline='') as f:
        reader=csv.DictReader(f)
        if tuple(reader.fieldnames or ())!=FIELDS: raise ValueError('Unexpected review columns')
        for row in reader:
            cid=row['case_id']; reviewer=row['reviewer_id'].strip()
            if cid not in expected or cid in out or json.loads(row['evidence_json'])!=expected[cid]['evidence']: raise ValueError(f'Modified, unknown or duplicate case: {cid}')
            p,r,h=row['priority'].strip().upper(),row['resource'].strip().lower(),row['human_review'].strip().lower()
            if not reviewer or p not in PRIORITY or r not in RESOURCE or h not in ('true','false'): raise ValueError(f'Incomplete/invalid review: {cid}')
            reviewers.add(reviewer);out[cid]=(p,r,h=='true')
    if set(out)!=set(expected) or len(reviewers)!=1: raise ValueError('Each CSV must contain every case and one reviewer ID')
    return next(iter(reviewers)),out


def freeze(folder):
    data=read_cases(folder); cases=data['cases']; a,x=read_review(folder/'reviewer-a.csv',cases); b,y=read_review(folder/'reviewer-b.csv',cases)
    if a==b: raise ValueError('Two distinct reviewers required')
    agreed={}; disagreement={}; agreement={}
    for c in cases:
        k=c['case_id']; s=c['split']; agreement.setdefault(s,{'total':0,'all':0,'priority':0,'resource':0,'review':0}); m=agreement[s];m['total']+=1
        for i,key in enumerate(('priority','resource','review')):m[key]+=int(x[k][i]==y[k][i])
        if x[k]==y[k]: agreed[k]=list(x[k]);m['all']+=1
        else:disagreement[k]={'a':list(x[k]),'b':list(y[k])}
    frozen={'cases_sha256':data['cases_sha256'],'reviewers':[a,b],'review_sha256':[digest(x),digest(y)],'labels':agreed,'disagreements':disagreement,'agreement':agreement,'limitation':'Reviewer IDs self-reported; no verified qualifications. Disputed cases excluded from primary metrics, retained here.'}
    save(folder/'labels.json',{'payload':frozen,'sha256':digest(frozen)})
    print(json.dumps(agreement,indent=2));print('Labels frozen. Disagreements are retained, not silently resolved.')


def distribution(values, labels):
    if set(values)!=set(labels): raise ValueError('Incomplete or unknown distribution labels')
    p=[float(values[k]) for k in labels]
    if not all(math.isfinite(v) and 0<=v<=1 for v in p) or not .99<=sum(p)<=1.01: raise ValueError('Invalid distribution')
    return [v/sum(p) for v in p]


def calibrate(p,t):
    z=[math.log(max(v,1e-12))/t for v in p]; z=[math.exp(v-max(z)) for v in z]; return [v/sum(z) for v in z]


def metrics(rows,t=1.):
    # Missing predictions count as incorrect; probability metrics are conditional on valid outputs.
    n=len(rows); good=[r for r in rows if r['prediction'] is not None]; pairs=[]
    for r in good:
        p=calibrate(r['prediction']['p'],t); target=PRIORITY.index(r['label'][0]); choice=PRIORITY.index(r['prediction']['priority']);pairs.append((p,target,choice))
    correct=sum(c==y for p,y,c in pairs)
    f1=[]; matrix=[[0]*5 for _ in PRIORITY]
    for r in rows:
        y=PRIORITY.index(r['label'][0]); c=PRIORITY.index(r['prediction']['priority']) if r['prediction'] else 4;matrix[y][c]+=1
    for i in range(4):
        tp=matrix[i][i]; den=sum(matrix[i])+sum(row[i] for row in matrix); f1.append(2*tp/den if den else 0.)
    ece=0.
    for b in range(10):
        bucket=[(p[c],c==y) for p,y,c in pairs if min(9,int(p[c]*10))==b]
        if bucket:ece+=len(bucket)*abs(statistics.mean(v for v,_ in bucket)-statistics.mean(c for _,c in bucket))
    coverage=[]
    for threshold in (.25,.35,.45,.55,.65,.75,.85,.95):
        accepted=[(y,c) for p,y,c in pairs if p[c]>=threshold]
        coverage.append({'threshold':threshold,'coverage':len(accepted)/n if n else None,'accepted':len(accepted),'error_rate':sum(y!=c for y,c in accepted)/len(accepted) if accepted else None,'critical_missed_among_accepted':sum(y==3 and c!=3 for y,c in accepted)})
    return {'n':n,'valid_predictions':len(good),'priority_accuracy':correct/n if n else None,'priority_macro_f1':statistics.mean(f1) if n else None,'priority_confusion_matrix':matrix,'priority_prediction_columns':[*PRIORITY,'MISSING'],'priority_label_rows':list(PRIORITY),'priority_class_support':[sum(r) for r in matrix],'resource_accuracy':sum(r['prediction']['resource']==r['label'][1] for r in good)/n if n else None,'review_accuracy':sum(r['prediction']['review']==r['label'][2] for r in good)/n if n else None,'review_recommendation_rate':sum(r['prediction']['review'] for r in good)/len(good) if good else None,'review_false_negative_count':sum(r['label'][2] and not r['prediction']['review'] for r in good),'priority_nll':statistics.mean(-math.log(max(p[y],1e-12)) for p,y,c in pairs) if pairs else None,'priority_ece':ece/len(pairs) if pairs else None,'risk_coverage':coverage}


def evaluate(folder):
    if sys.platform!='darwin' or os.uname().machine!='arm64':raise RuntimeError('Live evaluation requires Apple Silicon')
    from jevcity.schemas import LayaState
    from jevcity.decision_engine.laya_adapter.adapter import _live_agent
    from jevcity.decision_engine.laya_adapter.questions import QUESTIONS
    from jevcity.decision_engine.laya_adapter.state_text import render_state
    from jevcity.decision_engine.laya_adapter.normalize import to_raw, CHECKPOINT
    import copy,time,importlib.metadata
    data=read_cases(folder);frozen=load(folder/'labels.json');labels=frozen['payload']['labels']
    if digest(frozen['payload'])!=frozen['sha256'] or frozen['payload']['cases_sha256']!=data['cases_sha256']:raise ValueError('Frozen label integrity failure')
    if (folder/'evaluation.json').exists():raise FileExistsError('Evaluation already exists; do not retune on test. Create new experiment.')
    cases=[c for c in data['cases'] if c['case_id'] in labels]
    if any(sum(c['split']==s for c in cases)<8 for s in SPLITS):raise ValueError('Need at least eight agreed cases per split; increase sample size with new experiment')
    baseline={k:v.model_dump(mode='json') for k,v in QUESTIONS.items()};clarified=copy.deepcopy(baseline)
    clarified['needs_human_review']['instructions']='Does the available incident evidence contain a material uncertainty, contradiction, or missing prerequisite that requires human judgment before a simulated resource assignment?'
    clarified['needs_human_review']['criteria']={'true':'Material uncertainty, conflicting evidence or missing prerequisite requires a human decision.','false':'Evidence is sufficiently consistent for routine policy evaluation; no additional human judgment required by the evidence alone.'}
    clarified['priority']['instructions']='Classify the urgency indicated by the incident evidence. Distinguish immediate life-safety risk from significant but non-immediate risk. Do not equate uncertainty alone with urgency.'
    variants={'original':baseline,'clarified':clarified}; agent=_live_agent(); rows={v:[] for v in variants}
    for c in cases:
        for name,q in variants.items():
            if c['split']!='development':continue
            rows[name].append(predict_case(c,labels,agent,q,to_raw,render_state,LayaState))
    dev={k:metrics(v) for k,v in rows.items()}
    if not any(m['valid_predictions'] for m in dev.values()):raise RuntimeError('No valid development predictions')
    selected=max(variants,key=lambda k:(bool(dev[k]['valid_predictions']),dev[k]['priority_macro_f1'],dev[k]['review_accuracy'],dev[k]['resource_accuracy']))
    for c in cases:
        if c['split']!='calibration':continue
        # Baseline and frozen selected variant only; no test-based selection.
        for name in dict.fromkeys(('original',selected)):
            rows[name].append(predict_case(c,labels,agent,variants[name],to_raw,render_state,LayaState))
    cal=[r for r in rows[selected] if r['split']=='calibration']; candidates=[(metrics(cal,t)['priority_nll'],t) for t in TEMPERATURES]; candidates=[(n,t) for n,t in candidates if n is not None]
    if not candidates:raise RuntimeError('No usable calibration predictions')
    temperature=min(candidates)[1]
    for c in cases:
        if c['split']=='test':
            for name in dict.fromkeys(('original',selected)):
                rows[name].append(predict_case(c,labels,agent,variants[name],to_raw,render_state,LayaState))
    test=[r for r in rows[selected] if r['split']=='test'];original=[r for r in rows['original'] if r['split']=='test']
    result={'schema':'adip.intelligence.eval.v1','checkpoint':CHECKPOINT,'runtime_version':importlib.metadata.version('laya-mlx'),'cases_sha256':data['cases_sha256'],'labels_sha256':frozen['sha256'],'question_hashes':{k:digest(v) for k,v in variants.items()},'questions':variants,'development':dev,'selected':selected,'temperature':temperature,'calibration_raw':metrics(cal),'calibration_fitted':metrics(cal,temperature),'test_original':metrics(original),'test_selected_raw':metrics(test),'test_selected_calibrated':metrics(test,temperature),'reviewer_agreement':frozen['payload']['agreement'],'rows':rows,'limits':'Synthetic, mock-policy captured context; reviewer consensus subset; temperature rescales probabilities only, not decisions. Small test sample; no production changes or real dispatch accuracy claim. Research inference uses direct sequential runtime calls.'}
    save(folder/'evaluation.json',result);print(json.dumps({k:v for k,v in result.items() if k not in ('rows','questions')},indent=2))


def predict_case(c,labels,agent,q,to_raw,render_state,state_type):
    import time
    start=time.perf_counter(); row={'case_id':c['case_id'],'split':c['split'],'label':labels[c['case_id']],'prediction':None}
    try:
        raw=to_raw(agent.predict(render_state(state_type.model_validate(c['state'])),q))
        p=raw['priority'];r=raw['recommended_resource_type'];h=raw['needs_human_review']['noul']; probs=distribution(p['distribution'],PRIORITY);distribution(r['distribution'],RESOURCE[:-1])
        if p['choice'] not in PRIORITY or r['choice'] not in RESOURCE[:-1] or not math.isfinite(h) or not 0<=h<=1:raise ValueError('Bad model output')
        row['prediction']={'priority':p['choice'],'p':probs,'resource':r['choice'],'review':h>=.5,'review_score':h}
    except Exception as exc:row['error']=f'{type(exc).__name__}: {exc}'
    row['latency_ms']=(time.perf_counter()-start)*1000;return row


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('action',choices=['collect','freeze','evaluate']);p.add_argument('folder',type=Path);p.add_argument('--per-split',type=int,default=24);a=p.parse_args()
    if a.action=='collect':
        if not 12<=a.per_split<=120 or a.per_split%12:p.error('--per-split must be a multiple of 12, from 12 to 120')
        collect(a.folder,a.per_split)
    elif a.action=='freeze':freeze(a.folder)
    else:evaluate(a.folder)

if __name__=='__main__':main()
