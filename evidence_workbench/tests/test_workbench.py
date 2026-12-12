from pathlib import Path
import sys
import csv
import pytest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from benchmark import FEATURES, evaluate, read_data
from annotations import export_cases, score


def sample(path,year,duplicate=False):
    fields=['collision_index','collision_year','collision_severity',*FEATURES]
    with path.open('w',newline='') as f:
        w=csv.DictWriter(f,fieldnames=fields);w.writeheader()
        for i in range(60):
            label=i%3+1
            row={'collision_index':f'{year}-{0 if duplicate else i}','collision_year':year,'collision_severity':label}
            row.update({k:(label*10 if k=='speed_limit' else (i%5)+1) for k in FEATURES});w.writerow(row)


def test_temporal_benchmark(tmp_path):
    a,b=tmp_path/'a.csv',tmp_path/'b.csv';sample(a,2023);sample(b,2024)
    r=evaluate(a,b,source_kind='synthetic_test_fixture')
    assert r['train']['rows']==60 and r['test']['rows']==60
    assert sum(map(sum,r['models']['balanced_logistic_regression']['confusion_matrix']))==60
    assert r['models']['balanced_logistic_regression']['macro_f1']>r['models']['majority_baseline']['macro_f1']
    assert 'collision_severity' not in r['features']
    assert r['source_kind']=='synthetic_test_fixture'


def test_duplicate_rejected(tmp_path):
    a=tmp_path/'a.csv';sample(a,2023,True)
    with pytest.raises(ValueError,match='duplicate'):read_data(a,2023)


def test_wrong_year_rejected(tmp_path):
    a=tmp_path/'a.csv';sample(a,2023)
    with pytest.raises(ValueError,match='expected only'):read_data(a,2024)


def proof():
    return {'mode':'mock','source_kind':'seeded_simulator','raw_events':[{'incident_id':'i1','value':1}], 'snapshot':{'decisions':{'decisions':[{'incident_id':'i1','state':'HOLD_FOR_HUMAN','laya':{'status':'ok','suggested_priority':'HIGH','recommended_resource_type':'ambulance','suggested_needs_human_review':True}}]}}}


def test_blind_labels_and_score():
    p=proof();rows=export_cases(p);assert rows[0]['priority']=='' and 'laya' not in rows[0]['reports_json']
    rows[0].update(reviewer_id='reviewer-a',priority='HIGH',resource='ambulance',human_review='true')
    r=score(p,rows);assert r['metrics']['priority']['accuracy']==1 and r['mode']=='mock'


def test_blank_labels_rejected():
    p=proof()
    with pytest.raises(ValueError):score(p,export_cases(p))


def test_modified_reports_rejected():
    p=proof();rows=export_cases(p);rows[0]['reports_json']='[]'
    with pytest.raises(ValueError,match='modified'):score(p,rows)


def test_missing_prediction_is_incorrect():
    p=proof();p['snapshot']['decisions']['decisions'][0]['laya']['status']='timeout';rows=export_cases(p)
    rows[0].update(reviewer_id='reviewer-a',priority='HIGH',resource='ambulance',human_review='true')
    r=score(p,rows);assert r['metrics']['priority']['accuracy']==0 and r['metrics']['priority']['missing_predictions']==1
