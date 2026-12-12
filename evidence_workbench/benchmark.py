"""Independent road-collision severity benchmark, separate from dispatch policy."""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path
from urllib.request import urlopen
import shutil

SOURCE = 'https://www.gov.uk/government/statistical-data-sets/road-safety-open-data'
URL = 'https://data.dft.gov.uk/road-accidents-safety-data/dft-road-casualty-statistics-collision-{}.csv'
FEATURES = ['speed_limit', 'road_type', 'light_conditions', 'weather_conditions', 'road_surface_conditions', 'urban_or_rural_area', 'number_of_vehicles']
LABELS = [1, 2, 3]
NAMES = ['Fatal', 'Serious', 'Slight']


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def download(year, folder):
    path = folder / f'collisions-{year}.csv'
    if not path.exists():
        folder.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix('.partial')
        try:
            with urlopen(URL.format(year), timeout=90) as response, temp.open('wb') as f:
                shutil.copyfileobj(response, f)
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)
    return path


def read_data(path, year):
    import pandas as pd
    df = pd.read_csv(path, low_memory=False)
    df.columns = df.columns.str.strip().str.lower()
    aliases = {'accident_index': 'collision_index', 'accident_severity': 'collision_severity', 'accident_year': 'collision_year'}
    df = df.rename(columns={k:v for k,v in aliases.items() if v not in df.columns})
    required = ['collision_index', 'collision_severity', 'collision_year', *FEATURES]
    missing = sorted(set(required) - set(df.columns))
    if missing:
        raise ValueError(f'{path.name}: missing columns: {missing}')
    years = pd.to_numeric(df['collision_year'], errors='coerce')
    if not years.eq(year).all():
        raise ValueError(f'{path.name}: expected only {year} records')
    data = df[required].copy()
    data['collision_severity'] = pd.to_numeric(data['collision_severity'], errors='coerce')
    data = data.dropna(subset=['collision_index'])
    data = data[data.collision_severity.isin(LABELS)].copy()
    if data.collision_index.duplicated().any():
        raise ValueError(f'{path.name}: duplicate collision IDs')
    if set(data.collision_severity) != set(LABELS):
        raise ValueError(f'{path.name}: all three severity classes required')
    for key in FEATURES:
        data[key] = pd.to_numeric(data[key], errors='coerce').where(lambda s: s >= 0)
    return data


def evaluate(train_path, test_path, train_year=2023, test_year=2024, *, source_kind):
    import numpy as np
    from sklearn.compose import ColumnTransformer
    from sklearn.dummy import DummyClassifier
    from sklearn.impute import SimpleImputer
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import accuracy_score, balanced_accuracy_score, classification_report, confusion_matrix, f1_score, log_loss
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import OneHotEncoder
    if train_year >= test_year:
        raise ValueError('Training year must precede test year')
    train, test = read_data(train_path, train_year), read_data(test_path, test_year)
    if set(train.collision_index) & set(test.collision_index):
        raise ValueError('Overlapping collision IDs between train and test')
    x, y = train[FEATURES], train.collision_severity.astype(int)
    xt, yt = test[FEATURES], test.collision_severity.astype(int)
    def prep():
        return ColumnTransformer([('coded', make_pipeline(SimpleImputer(strategy='constant', fill_value=-1), OneHotEncoder(handle_unknown='ignore')), FEATURES)])
    models = {'majority_baseline': make_pipeline(prep(), DummyClassifier(strategy='prior')),
              'balanced_logistic_regression': make_pipeline(prep(), LogisticRegression(class_weight='balanced', max_iter=1000, random_state=42))}
    results = {}
    for name, model in models.items():
        model.fit(x, y)
        pred = model.predict(xt)
        prob = model.predict_proba(xt)
        conf = np.max(prob, axis=1)
        correct = np.asarray(pred == yt)
        ece = 0.0
        for ix in range(15):
            mask = (conf >= ix/15) & (conf < (ix+1)/15 if ix < 14 else conf <= 1)
            if mask.any():
                ece += float(mask.mean() * abs(correct[mask].mean() - conf[mask].mean()))
        results[name] = {'accuracy': float(accuracy_score(yt,pred)), 'balanced_accuracy': float(balanced_accuracy_score(yt,pred)), 'macro_f1': float(f1_score(yt,pred,labels=LABELS,average='macro',zero_division=0)), 'ece_15_bins': ece, 'log_loss': float(log_loss(yt,prob,labels=LABELS)), 'confusion_matrix': confusion_matrix(yt,pred,labels=LABELS).tolist(), 'per_class': classification_report(yt,pred,labels=LABELS,target_names=NAMES,output_dict=True,zero_division=0)}
    return {'schema':'adip.external_severity.v1','source_kind':source_kind,'source_page':SOURCE,'target':'Police-recorded collision severity, not dispatch priority','label_order':NAMES,'features':FEATURES,'excluded':'Collision severity, casualty count, severity adjustment, IDs and post-outcome fields excluded from features. Observational fields may still be recorded after the incident.','train':{'year':train_year,'rows':len(train),'sha256':digest(train_path),'class_counts':{str(k):int(v) for k,v in y.value_counts().items()}},'test':{'year':test_year,'rows':len(test),'sha256':digest(test_path),'class_counts':{str(k):int(v) for k,v in yt.value_counts().items()}},'models':results,'macro_f1_delta':results['balanced_logistic_regression']['macro_f1']-results['majority_baseline']['macro_f1'],'limits':'Great Britain injury collisions reported to police; not a prospective emergency-dispatch trial, Peshawar dataset, or evaluation of Laya. No promotion into the live engine.'}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--data-dir',type=Path,default=Path(__file__).parent/'local-data')
    p.add_argument('--train',type=Path); p.add_argument('--test',type=Path)
    p.add_argument('--output',type=Path,default=Path(__file__).parent/'proof-output'/'external-benchmark.json')
    a=p.parse_args()
    if (a.train is None) != (a.test is None): p.error('Provide both --train and --test, or neither')
    if a.train is None:
        a.train=download(2023,a.data_dir); a.test=download(2024,a.data_dir)
        kind='public_dft_stats19'
    else:
        kind='user_supplied_csv_unverified'
    report=evaluate(a.train,a.test,source_kind=kind)
    a.output.parent.mkdir(parents=True,exist_ok=True)
    a.output.write_text(json.dumps(report,indent=2,allow_nan=False)+'\n')
    print(f'Evidence: {a.output}'); print(json.dumps({k:{m:v[m] for m in ('accuracy','macro_f1','balanced_accuracy')} for k,v in report['models'].items()},indent=2))

if __name__=='__main__': main()
