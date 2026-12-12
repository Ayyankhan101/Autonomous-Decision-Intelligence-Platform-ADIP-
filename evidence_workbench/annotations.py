"""Export blind review cases from a proof run; score independently supplied labels."""
import argparse
import csv
import hashlib
import json
from pathlib import Path
from sklearn.metrics import accuracy_score, f1_score, confusion_matrix

FIELDS=['incident_id','reports_json','reviewer_id','priority','resource','human_review']
PRIORITIES=['LOW','MEDIUM','HIGH','CRITICAL']
RESOURCES=['ambulance','fire_truck','police_unit','flood_response_unit','traffic_management_unit','none']

def export_cases(report):
    data=report['snapshot']['decisions']['decisions']
    latest={d['incident_id']:d for d in data}
    return [{'incident_id':i,'reports_json':json.dumps([r for r in report['raw_events'] if r.get('incident_id')==i],ensure_ascii=False),'reviewer_id':'','priority':'','resource':'','human_review':''} for i,d in latest.items() if d.get('laya') and d.get('state')!='REJECTED_INPUT']

def score(report, rows):
    latest={d['incident_id']:d for d in report['snapshot']['decisions']['decisions']}
    ids=set(); results={k:{'labels':[],'predictions':[],'missing':0} for k in ('priority','resource','human_review')}
    cases={r['incident_id']:r['reports_json'] for r in export_cases(report)}
    if not rows: raise ValueError('No independent reviews provided')
    for row in rows:
        id=row['incident_id']
        if id in ids or id not in cases or row['reports_json']!=cases[id]: raise ValueError(f'Duplicate, unknown, or modified incident {id}')
        ids.add(id)
        if not row['reviewer_id'].strip(): raise ValueError(f'Missing reviewer identifier for {id}')
        actual=[row['priority'],row['resource'],row['human_review'].lower()]
        if actual[0] not in PRIORITIES or actual[1] not in RESOURCES or actual[2] not in ('true','false'): raise ValueError(f'Incomplete or invalid labels for {id}')
        laya=latest[id]['laya']
        ok=laya.get('status')=='ok'
        p=laya.get('suggested_priority') if ok else None
        r=laya.get('recommended_resource_type') if ok else None
        h=laya.get('suggested_needs_human_review') if ok else None
        preds=[p,r,str(h).lower() if isinstance(h,bool) else None]
        for key,a,b in zip(results,actual,preds):
            results[key]['labels'].append(a)
            results[key]['predictions'].append(b if b is not None else 'MISSING')
            results[key]['missing']+=int(b is None)
    out={}
    for key,v in results.items():
        labels={'priority':PRIORITIES,'resource':RESOURCES,'human_review':['false','true']}[key]+['MISSING']
        if not set(v['predictions']).issubset(labels):
            raise ValueError(f'Unexpected {key} prediction')
        out[key]={'n':len(v['labels']),'missing_predictions':v['missing'],'accuracy':accuracy_score(v['labels'],v['predictions']),'macro_f1':f1_score(v['labels'],v['predictions'],labels=sorted(set(v['labels'])),average='macro',zero_division=0),'confusion_labels':labels,'confusion_matrix':confusion_matrix(v['labels'],v['predictions'],labels=labels).tolist()}
    return {'schema':'adip.review.v1','mode':report['mode'],'source_kind':report['source_kind'],'label_provenance':'User-supplied reviewer labels; reviewer independence not authenticated','reviewed':len(ids),'eligible':len(cases),'metrics':out,'limits':'Synthetic scenarios; reviewer labels do not establish real-world dispatch accuracy. Blank labels never scored.'}

def main():
    p=argparse.ArgumentParser(description=__doc__); p.add_argument('proof',type=Path); p.add_argument('csv',type=Path); p.add_argument('--score',action='store_true'); p.add_argument('--output',type=Path,default=Path(__file__).parent/'proof-output'/'review-benchmark.json'); a=p.parse_args()
    report=json.loads(a.proof.read_text())
    if a.score:
        with a.csv.open(newline='') as f: rows=list(csv.DictReader(f))
        result=score(report,rows); result['proof_sha256']=hashlib.sha256(a.proof.read_bytes()).hexdigest(); result['labels_sha256']=hashlib.sha256(a.csv.read_bytes()).hexdigest(); a.output.parent.mkdir(parents=True,exist_ok=True); a.output.write_text(json.dumps(result,indent=2)+'\n'); print(a.output)
    else:
        with a.csv.open('x',newline='') as f:
            w=csv.DictWriter(f,fieldnames=FIELDS); w.writeheader(); w.writerows(export_cases(report))
        print(a.csv)
if __name__=='__main__': main()
