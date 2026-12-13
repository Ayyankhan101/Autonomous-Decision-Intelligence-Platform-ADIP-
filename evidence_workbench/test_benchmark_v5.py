import numpy as np
import pandas as pd
import pytest
from evidence_workbench import benchmark_v5 as b


def fixture(n,prefix):
    rng=np.random.default_rng(42)
    return pd.DataFrame({**{k:rng.integers(1,4,n) for k in b.FEATURES},'collision_severity':np.resize([1,2,3],n),'time':np.resize(['08:30','17:30','bad'],n),'date':'01/02/2023','junction_detail':rng.integers(0,4,n),'number_of_casualties':np.resize([1,2,3],n)},index=[f'{prefix}{i}' for i in range(n)])


def test_allowlist_and_missing_time():
    x,cats=b.features(fixture(12,'a'),['time','date','junction_detail'])
    assert 'number_of_casualties' not in x and 'collision_severity' not in x
    assert np.isnan(x.hour_sin.iloc[2]) and np.isfinite(x.hour_sin.iloc[0])
    assert 'speed_road_type' in cats


def test_smoke():
    r=b.evaluate(fixture(90,'a'),fixture(45,'b'),iterations=3,jobs=1)
    assert set(r['models'])=={'majority_baseline','catboost_original','catboost_extended'}
    assert sum(map(sum,r['models']['catboost_extended']['confusion_matrix']))==45
    assert r['selected_on_validation'] in ('catboost_original','catboost_extended')


def test_duplicate_ids():
    with pytest.raises(ValueError,match='Overlapping'):b.evaluate(fixture(90,'a'),fixture(45,'a'))
