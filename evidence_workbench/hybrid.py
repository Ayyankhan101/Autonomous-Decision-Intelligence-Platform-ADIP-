"""Research-only hybrid advisory. No resource assignments or production policy writes."""
from __future__ import annotations
import argparse
import copy
import math
import statistics
import sys
import os
from pathlib import Path
from . import intelligence as base

FRESH_SEEDS = {'development': 142031, 'calibration': 242031, 'test': 342031}
TASKS = ('priority', 'resource', 'review')
RESOURCE_BY_TYPE = {'accident':'ambulance','fire':'fire_truck','flood':'flood_response_unit','traffic_spike':'traffic_management_unit'}


def labels_by_task(folder):
    data = base.read_cases(folder)
    envelope = base.load(folder/'labels.json')
    frozen = envelope['payload']
    if base.digest(frozen) != envelope['sha256'] or frozen['cases_sha256'] != data['cases_sha256']:
        raise ValueError('Frozen label integrity failure')
    cases = data['cases']
    a, x = base.read_review(folder/'reviewer-a.csv', cases)
    b, y = base.read_review(folder/'reviewer-b.csv', cases)
    if a == b or frozen['reviewers'] != [a,b] or frozen['review_sha256'] != [base.digest(x),base.digest(y)]:
        raise ValueError('Reviewer files differ from frozen labels')
    labels = {k:{task:x[k][i] for i,task in enumerate(TASKS) if x[k][i]==y[k][i]} for k in x}
    return data, envelope, labels


def resource_advisory(state, model_resource):
    expected = RESOURCE_BY_TYPE.get(state.get('incident_type'))
    if expected is None:
        return {'resource':None,'availability':'unknown','compatible':False}
    count = state.get('available_ambulances') if expected == 'ambulance' else None
    availability = 'unknown' if count is None else ('available' if count > 0 else 'unavailable')
    # A compatible resource type is a suggestion, not a specific unit or permission.
    return {'resource':expected,'availability':availability,'compatible':model_resource==expected}


def review_advisory(state, prediction, resource):
    if prediction is None:
        return True
    # Conservative research candidate. Unknown availability must not be assumed available.
    return bool(prediction['review'] or state.get('data_quality_reasons')
                or state.get('data_quality_score') is None or state['data_quality_score'] >= .5
                or resource['availability'] != 'available' or not resource['compatible']
                or state.get('severity_prediction') != prediction['priority']
                or prediction['priority'] in ('HIGH','CRITICAL'))


def questions(original):
    q = copy.deepcopy(original)
    q['priority']['instructions']='Classify the urgency indicated by the incident evidence. Distinguish immediate life-safety risk from significant but non-immediate risk. Do not equate uncertainty alone with urgency.'
    priority = copy.deepcopy(original); priority['priority']=copy.deepcopy(q['priority'])
    resource = copy.deepcopy(original)
    resource['recommended_resource_type']['instructions']='Select the primary response capability appropriate for the incident type and reported harm, not a specific unit or a dispatch authorization. Do not substitute congestion control for medical needs.'
    review = copy.deepcopy(original)
    review['needs_human_review']['instructions']='Does the available incident evidence contain material uncertainty, contradiction, or missing prerequisites requiring human judgment before simulated assignment?'
    review['needs_human_review']['criteria']={'true':'Material uncertainty, conflicting evidence or missing prerequisite requires human judgment.','false':'Evidence is sufficiently consistent for routine policy evaluation; no additional judgment required by evidence alone.'}
    return {'original':original,'priority_only':priority,'resource_only':resource,'review_only':review}


def task_metrics(rows, task):
    # Each row has a task-specific consensus label; missing predictions count as incorrect.
    domain = {'priority':base.PRIORITY,'resource':base.RESOURCE,'review':(False,True)}[task]
    n=len(rows); matrix=[[0]*(len(domain)+1) for _ in domain]
    for actual, pred in rows:
        matrix[domain.index(actual)][domain.index(pred) if pred in domain else len(domain)] += 1
    f1=[]
    for i in range(len(domain)):
        den=sum(matrix[i])+sum(row[i] for row in matrix)
        f1.append(2*matrix[i][i]/den if den else 0.)
    return {'n':n,'accuracy':sum(matrix[i][i] for i in range(len(domain)))/n if n else None,
            'macro_f1_fixed_classes':statistics.mean(f1) if n else None,
            'label_order':list(domain),'prediction_columns':[*domain,'MISSING'],'matrix':matrix,
            'missing':sum(row[-1] for row in matrix),
            'critical_missed':sum(matrix[3])-matrix[3][3] if task=='priority' else None,
            'review_required_missed_or_missing':sum(matrix[1])-matrix[1][1] if task=='review' else None}


def candidate_value(case, prediction, task, candidate):
    if candidate == 'compatible_resource':
        return resource_advisory(case['state'], prediction.get('resource') if prediction else None)['resource']
    if candidate == 'conservative_review':
        return review_advisory(case['state'],prediction,resource_advisory(case['state'],prediction.get('resource') if prediction else None))
    if candidate == 'severity_signal':
        return case['state'].get('severity_prediction')
    return prediction.get(task) if prediction else None


def score(cases, labels, predictions, task, candidate):
    source={'compatible_resource':'resource_only','conservative_review':'review_only','severity_signal':'original'}.get(candidate,candidate)
    return task_metrics([(labels[c['case_id']][task],candidate_value(c,predictions.get(source,{}).get(c['case_id']),task,candidate)) for c in cases if task in labels[c['case_id']]],task)


def select(task, results):
    if not results or not all(m['n'] for m in results.values()): raise ValueError('No task consensus')
    # Review selection penalizes false negatives before accuracy. Always hold is a baseline, not a failure to hide.
    if task=='review':
        return max(results,key=lambda k:(-results[k]['review_required_missed_or_missing'],results[k]['accuracy']))
    return max(results,key=lambda k:(results[k]['macro_f1_fixed_classes'],results[k]['accuracy']))


def evaluate(folder):
    if sys.platform!='darwin' or os.uname().machine!='arm64': raise RuntimeError('Live evaluation requires Apple Silicon')
    from jevcity.schemas import LayaState
    from jevcity.decision_engine.laya_adapter.adapter import _live_agent
    from jevcity.decision_engine.laya_adapter.questions import QUESTIONS
    from jevcity.decision_engine.laya_adapter.state_text import render_state
    from jevcity.decision_engine.laya_adapter.normalize import to_raw, CHECKPOINT
    import importlib.metadata
    data, frozen, labels = labels_by_task(folder)
    cases = data['cases']
    if any(c['session_seed'] not in range(FRESH_SEEDS[c['split']],FRESH_SEEDS[c['split']]+120) for c in cases): raise ValueError('Use fresh Milestone 2B cases, not the examined 2A dataset')
    output=folder/'hybrid-evaluation.json'
    if output.exists(): raise FileExistsError('Experiment already evaluated; collect a new dataset before retuning')
    groups={s:[c for c in cases if c['split']==s] for s in FRESH_SEEDS}
    for s, group in groups.items():
        for t in TASKS:
            if sum(t in labels[c['case_id']] for c in group)<8: raise ValueError(f'Insufficient consensus: {s}/{t}')
    variants=questions({k:v.model_dump(mode='json') for k,v in QUESTIONS.items()})
    agent=_live_agent(); predictions={k:{} for k in variants}; failures=[]
    def run(group,names):
        for c in group:
            for name in names:
                row=base.predict_case(c,{c['case_id']:None},agent,variants[name],to_raw,render_state,LayaState)
                predictions[name][c['case_id']]=row['prediction']
                if row['prediction'] is None: failures.append({'case_id':c['case_id'],'variant':name,'error':row.get('error')})
    options={'priority':['original','priority_only','severity_signal'],'resource':['original','resource_only','compatible_resource'],'review':['original','review_only','conservative_review']}
    run(groups['development'],variants)
    dev={t:{k:score(groups['development'],labels,predictions,t,k) for k in options[t]} for t in TASKS}
    chosen={t:select(t,dev[t]) for t in TASKS}
    if not any(predictions['original'].values()): raise RuntimeError('Original model produced no valid development responses')
    # Only evaluate preselected candidates and original on test; calibrate selected Laya priority separately.
    source={'compatible_resource':'resource_only','conservative_review':'review_only','severity_signal':'original'}
    selected_sources=list(dict.fromkeys(['original']+[source.get(k,k) for k in chosen.values()]))
    run(groups['calibration'],selected_sources)
    priority_name=chosen['priority']; temp=None; calibration=None
    def priority_rows(group):
        return [{'label':[labels[c['case_id']]['priority'],None,None],'prediction':predictions[priority_name].get(c['case_id'])} for c in group if 'priority' in labels[c['case_id']]]
    def probability_metrics(rows,t):
        pairs=[(base.calibrate(r['prediction']['p'],t),base.PRIORITY.index(r['label'][0]),base.PRIORITY.index(r['prediction']['priority'])) for r in rows if r['prediction'] is not None]
        if not pairs:return {'n':len(rows),'valid':0,'nll':None,'ece':None}
        ece=0.
        for b in range(10):
            bucket=[(p[c],c==y) for p,y,c in pairs if min(9,int(p[c]*10))==b]
            if bucket:ece+=len(bucket)*abs(statistics.mean(v for v,_ in bucket)-statistics.mean(ok for _,ok in bucket))
        return {'n':len(rows),'valid':len(pairs),'nll':statistics.mean(-math.log(max(p[y],1e-12)) for p,y,c in pairs),'ece':ece/len(pairs)}
    if priority_name in variants:
        rows=priority_rows(groups['calibration']); fits=[(probability_metrics(rows,t)['nll'],t) for t in base.TEMPERATURES]; fits=[(n,t) for n,t in fits if n is not None]
        if fits:temp=min(fits)[1];calibration={'raw':probability_metrics(rows,1.),'fitted':probability_metrics(rows,temp)}
    run(groups['test'],selected_sources)
    test={t:{'original':score(groups['test'],labels,predictions,t,'original'),'selected':score(groups['test'],labels,predictions,t,chosen[t])} for t in TASKS}
    result={'schema':'adip.hybrid.v5.research','cases_sha256':data['cases_sha256'],'labels_sha256':frozen['sha256'],'checkpoint':CHECKPOINT,'runtime_version':importlib.metadata.version('laya-mlx'),'questions':variants,'question_hashes':{k:base.digest(v) for k,v in variants.items()},'development':dev,'selected':chosen,'test':test,'temperature':temp,'calibration':calibration,'test_probability':{'raw':probability_metrics(priority_rows(groups['test']),1.),'fitted':probability_metrics(priority_rows(groups['test']),temp)} if temp is not None else None,'failures':failures,'predictions':predictions,'limits':'Synthetic mock-policy contexts, self-reported reviewer identities, task-specific agreement only. Resource compatibility is a type heuristic; non-ambulance availability unknown. No live policy mutation, dispatch or clinical validation.'}
    base.save(output,result); print('Saved',output)
    import json
    print(json.dumps({'selected':chosen,'test':test,'temperature':temp,'failed_inferences':len(failures)},indent=2))


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('action',choices=['collect','freeze','evaluate']);p.add_argument('folder',type=Path);p.add_argument('--per-split',type=int,default=36);a=p.parse_args()
    try:
        if a.action=='collect':
            if not 12<=a.per_split<=120 or a.per_split%12: p.error('Use a multiple of 12 from 12 to 120')
            old=base.SPLITS; base.SPLITS=FRESH_SEEDS
            try:base.collect(a.folder,a.per_split)
            finally:base.SPLITS=old
        elif a.action=='freeze':base.freeze(a.folder)
        else:evaluate(a.folder)
    except (ValueError,FileNotFoundError,FileExistsError,RuntimeError) as exc:p.exit(2,f'Hybrid research: {exc}\n')

if __name__=='__main__': main()
