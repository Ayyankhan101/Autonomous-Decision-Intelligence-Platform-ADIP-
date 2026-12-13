"""Small model-free tests; real public-data training and MLX run remain local."""
import copy
from pathlib import Path
import sys
import pytest
sys.path.insert(0,str(Path(__file__).parent))
from diagnostics import analyze, compare
from benchmark_v3 import evaluate
from benchmark import FEATURES
from supervised import review


def example():
    d={'decision_id':'d1','incident_id':'i1','state':'HOLD_FOR_HUMAN','priority':'HIGH','recommended_resources':['ambulance'],'matched_rules':['gate'],'laya':{'answer_confidence_priority':.3,'suggested_needs_human_review':True,'latency_ms':200},'trust':{'source_scores':{'s1':.8}}}
    return {'mode':'live','source_kind':'seeded_simulator','revision':'x','seeds':[42,7],'dataset':{'sha256':'x'},'raw_events':[], 'snapshot':{'decisions':{'decisions':[d]},'incidents':{'incidents':[{'incident_id':'i1','incident_type':'accident','validation_status':'valid','lifecycle':'validated'}]},'resources':{'resources':[{'resource_id':'a1','type':'ambulance','status':'available'}]},'audit':{'entries':[]},'state':{}}}


def test_diagnostics():
    r=analyze(example());assert r['below_existing_gate']==1 and r['mean_priority_confidence']==.3 and r['assigned_units']==0

def test_compare_rejects_different_inputs():
    a=example();b=copy.deepcopy(a);b['raw_events']=[{'new':1}]
    with pytest.raises(ValueError):compare(a,b)

def test_review_cancel_no_network():
    assert review(None,example(),ask=lambda _: '',say=lambda _:None)['status']=='skipped'

def test_benchmark():
    import pandas as pd
    def frame(year):
        rows=[]
        for i in range(120):
            y=i%3+1;row={'collision_index':f'{year}-{i}','collision_severity':y}
            row.update({k:(y*20 if k=='speed_limit' else i%4+1) for k in FEATURES});rows.append(row)
        return pd.DataFrame(rows)
    r=evaluate(frame(2023),frame(2024),jobs=1)
    assert set(r['models'])=={'majority_baseline','balanced_logistic_regression','random_forest','hist_gradient_boosting'}
    assert r['selected_on_validation'] in r['validation'] and r['validation_rows']==24
    assert all(sum(map(sum,m['confusion_matrix']))==120 for m in r['models'].values())
