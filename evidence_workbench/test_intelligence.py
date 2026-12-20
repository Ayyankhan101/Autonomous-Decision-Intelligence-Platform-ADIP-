import csv
import json
import pytest
from evidence_workbench import intelligence as m


def test_calibration_preserves_rank():
    p=[.1,.2,.3,.4]
    assert m.calibrate(p,1)==pytest.approx(p)
    assert max(m.calibrate(p,.5))>.4
    assert sum(m.calibrate(p,2))==pytest.approx(1)


@pytest.mark.parametrize('values',[{'LOW':1},dict(zip(m.PRIORITY,[.2,.2,.2,.2])),dict(zip(m.PRIORITY,[float('nan'),.2,.3,.5]))])
def test_reject_malformed(values):
    with pytest.raises(ValueError):m.distribution(values,m.PRIORITY)


def test_failure_counts_in_accuracy():
    rows=[{'label':['CRITICAL','ambulance',True],'prediction':None},{'label':['LOW','ambulance',False],'prediction':{'p':[.7,.1,.1,.1],'priority':'LOW','resource':'ambulance','review':False}}]
    result=m.metrics(rows)
    assert result['priority_accuracy']==.5
    assert result['priority_confusion_matrix'][3][4]==1
    assert result['risk_coverage'][0]['coverage']==.5
    assert m.metrics([rows[0]])['priority_nll'] is None


def fixture(folder, same=False, tamper=False):
    cases=[{'case_id':str(i),'split':s,'session_seed':i,'evidence':{'n':i}} for i,s in enumerate(m.SPLITS)]
    m.save(folder/'cases.json',{'cases':cases,'cases_sha256':m.digest(cases)})
    for reviewer in ('a','b'):
        with (folder/f'reviewer-{reviewer}.csv').open('w',newline='') as f:
            w=csv.DictWriter(f,fieldnames=m.FIELDS);w.writeheader()
            for i,c in enumerate(cases):w.writerow({'case_id':c['case_id'],'evidence_json':json.dumps({'n':99} if tamper else c['evidence']),'reviewer_id':'a' if same else reviewer,'priority':'HIGH' if reviewer=='b' and i==1 else 'LOW','resource':'ambulance','human_review':'false'})
    return cases


def test_freeze_disagreements(tmp_path):
    fixture(tmp_path);m.freeze(tmp_path);f=m.load(tmp_path/'labels.json')['payload']
    assert len(f['labels'])==2 and len(f['disagreements'])==1
    with pytest.raises(FileExistsError):m.freeze(tmp_path)


def test_distinct_reviewers(tmp_path):
    fixture(tmp_path,same=True)
    with pytest.raises(ValueError,match='distinct'):m.freeze(tmp_path)


def test_modified_evidence(tmp_path):
    fixture(tmp_path,tamper=True)
    with pytest.raises(ValueError,match='Modified'):m.freeze(tmp_path)


def test_case_hash(tmp_path):
    fixture(tmp_path);p=tmp_path/'cases.json';d=m.load(p);d['cases'][0]['evidence']['n']=99;p.write_text(json.dumps(d))
    with pytest.raises(ValueError,match='integrity'):m.read_cases(tmp_path)
