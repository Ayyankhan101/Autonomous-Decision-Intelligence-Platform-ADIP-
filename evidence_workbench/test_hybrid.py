import json
import csv
import pytest
from evidence_workbench import hybrid as h, intelligence as b


def test_compatible_resource():
    r=h.resource_advisory({'incident_type':'accident','available_ambulances':0},'traffic_management_unit')
    assert r=={'resource':'ambulance','availability':'unavailable','compatible':False}
    assert h.resource_advisory({'incident_type':'fire'},'fire_truck')['availability']=='unknown'


def test_conservative_review():
    s={'incident_type':'accident','available_ambulances':1,'severity_prediction':'LOW','data_quality_score':0.,'data_quality_reasons':[]}
    p={'priority':'LOW','resource':'ambulance','review':False}
    assert not h.review_advisory(s,p,h.resource_advisory(s,p['resource']))
    assert h.review_advisory(s,None,{})
    assert h.review_advisory(dict(s,data_quality_score=.5),p,h.resource_advisory(s,p['resource']))
    assert h.review_advisory(s,dict(p,priority='HIGH'),h.resource_advisory(s,p['resource']))


def test_missing_predictions_count_as_errors():
    m=h.task_metrics([(True,None),(True,False),(False,False)],'review')
    assert m['missing']==1 and m['review_required_missed_or_missing']==2 and m['accuracy']==1/3
    assert h.task_metrics([('CRITICAL','HIGH'),('CRITICAL',None)],'priority')['critical_missed']==2


def test_review_selection_prioritizes_missed_requirements():
    r={'a':h.task_metrics([(True,False),(False,False),(False,False)],'review'),'b':h.task_metrics([(True,True),(False,True),(False,True)],'review')}
    assert h.select('review',r)=='b'


def test_variants_do_not_mutate_original():
    q={k:{'instructions':'original','criteria':{}} for k in ('priority','recommended_resource_type','needs_human_review')}
    out=h.questions(q)
    assert q['priority']['instructions']=='original'
    assert out['priority_only']['recommended_resource_type']==q['recommended_resource_type']
    assert out['resource_only']['priority']==q['priority']


def test_task_specific_consensus_and_integrity(tmp_path):
    cases=[{'case_id':s,'split':s,'session_seed':seed,'evidence':{'sample':s}} for s,seed in h.FRESH_SEEDS.items()]
    b.save(tmp_path/'cases.json',{'cases':cases,'cases_sha256':b.digest(cases)})
    for who,priority in [('a','HIGH'),('b','MEDIUM')]:
        with (tmp_path/f'reviewer-{who}.csv').open('w',newline='') as f:
            w=csv.DictWriter(f,fieldnames=b.FIELDS);w.writeheader()
            for c in cases:w.writerow(dict(case_id=c['case_id'],evidence_json=json.dumps(c['evidence']),reviewer_id=who,priority=priority,resource='ambulance',human_review='true'))
    b.freeze(tmp_path)
    _,_,labels=h.labels_by_task(tmp_path)
    assert all(v=={'resource':'ambulance','review':True} for v in labels.values())
    p=tmp_path/'reviewer-a.csv';p.write_text(p.read_text().replace('HIGH','LOW'))
    with pytest.raises(ValueError,match='differ'):h.labels_by_task(tmp_path)
