"""Retrospective STATS19 feature ablation. No production model or dispatch changes."""
from __future__ import annotations
import argparse
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.dummy import DummyClassifier
from sklearn.metrics import accuracy_score, balanced_accuracy_score, f1_score, log_loss, confusion_matrix, classification_report
from sklearn.model_selection import train_test_split
from sklearn.utils.class_weight import compute_sample_weight
from catboost import CatBoostClassifier
from .benchmark import FEATURES, LABELS, NAMES, SOURCE, download, read_data, digest

# Explicit allowlist. No casualty counts, adjustment, police attendance, IDs, location IDs or outcome proxies.
OPTIONAL = ('first_road_class','junction_detail','junction_control','day_of_week','time','date')
NUMERIC = ('speed_limit','number_of_vehicles','hour_sin','hour_cos','month_sin','month_cos')


def load_year(path,year):
    clean=read_data(path,year).set_index('collision_index')
    raw=pd.read_csv(path,low_memory=False)
    raw.columns=raw.columns.str.strip().str.lower()
    if 'collision_index' not in raw:raw=raw.rename(columns={'accident_index':'collision_index'})
    raw=raw.set_index('collision_index'); raw.index=raw.index.astype(str); clean.index=clean.index.astype(str)
    if raw.index.duplicated().any():raise ValueError('Duplicate raw collision identifiers')
    if not clean.index.isin(raw.index).all():raise ValueError('Raw and cleaned rows do not align')
    return clean.join(raw[[k for k in OPTIONAL if k in raw]],how='left')


def features(frame, extra=()):
    x=frame[list(FEATURES)].copy()
    for key in extra:
        if key=='time':
            hm=frame[key].astype('string').str.extract(r'^(\d{1,2}):(\d{2})$').astype(float)
            hour=(hm[0]+hm[1]/60).where(hm[0].between(0,23)&hm[1].between(0,59))
            x['hour_sin']=np.sin(hour*2*np.pi/24);x['hour_cos']=np.cos(hour*2*np.pi/24)
        elif key=='date':
            month=pd.to_datetime(frame[key],format='%d/%m/%Y',errors='coerce').dt.month
            # Some releases use ISO dates.
            month=month.fillna(pd.to_datetime(frame[key],format='%Y-%m-%d',errors='coerce').dt.month)
            x['month_sin']=np.sin((month-1)*2*np.pi/12);x['month_cos']=np.cos((month-1)*2*np.pi/12)
        else:x[key]=pd.to_numeric(frame[key],errors='coerce').where(lambda s:s>=0)
    if extra:
        # Interactions of road context and speed, represented categorically without target information.
        x['speed_road_type']=x['speed_limit'].astype('string').fillna('unknown')+'|'+x['road_type'].astype('string').fillna('unknown')
        x['light_weather']=x['light_conditions'].astype('string').fillna('unknown')+'|'+x['weather_conditions'].astype('string').fillna('unknown')
    cats=[k for k in x if k not in NUMERIC]
    for k in cats:x[k]=x[k].astype('string').fillna('unknown').astype(str)
    for k in x.columns.difference(cats):x[k]=pd.to_numeric(x[k],errors='coerce').astype(float)
    return x,cats


def metrics(y,p,prob):
    p=np.asarray(p).reshape(-1); y=np.asarray(y); conf=prob.max(axis=1); ece=0.
    for b in range(15):
        mask=np.minimum(14,(conf*15).astype(int))==b
        if mask.any():ece+=float(mask.mean()*abs((y[mask]==p[mask]).mean()-conf[mask].mean()))
    return {'accuracy':float(accuracy_score(y,p)),'balanced_accuracy':float(balanced_accuracy_score(y,p)),'macro_f1':float(f1_score(y,p,labels=LABELS,average='macro',zero_division=0)),'log_loss':float(log_loss(y,prob,labels=LABELS)),'ece_15_bins':ece,'confusion_matrix':confusion_matrix(y,p,labels=LABELS).tolist(),'per_class':classification_report(y,p,labels=LABELS,target_names=NAMES,output_dict=True,zero_division=0)}


def evaluate(train,test,*,iterations=150,jobs=4):
    if set(train.index)&set(test.index):raise ValueError('Overlapping train and test collisions')
    if not train.index.is_unique or not test.index.is_unique:raise ValueError('Duplicate collisions')
    extras=[k for k in OPTIONAL if k in train and k in test]
    if not extras:raise ValueError('No additional source fields in both years; cannot run feature ablation')
    y=train.collision_severity.astype(int);yt=test.collision_severity.astype(int)
    fit,val=train_test_split(np.arange(len(train)),test_size=.2,random_state=42,stratify=y)
    validation={};results={}; configs={'majority_baseline':(),'catboost_original':(),'catboost_extended':extras}
    # Matched algorithm, random seed, sample weights and split across both feature sets.
    def model(name,x,cats,labels):
        if name=='majority_baseline':return DummyClassifier(strategy='prior').fit(np.zeros((len(x),1)),labels)
        return CatBoostClassifier(iterations=iterations,depth=6,learning_rate=.08,thread_count=jobs,random_seed=42,verbose=False,allow_writing_files=False,cat_features=cats).fit(x,labels,sample_weight=compute_sample_weight('balanced',labels))
    def assess(name,m,x,labels):
        if name=='majority_baseline':x=np.zeros((len(x),1))
        if list(m.classes_)!=LABELS:raise ValueError('Unexpected class order')
        return metrics(labels,m.predict(x),m.predict_proba(x))
    for name,cols in configs.items():
        x,cats=features(train,cols);m=model(name,x.iloc[fit],cats,y.iloc[fit]);validation[name]=assess(name,m,x.iloc[val],y.iloc[val]);print(name,'validation macro F1:',round(validation[name]['macro_f1'],4),flush=True)
    selected=max(('catboost_original','catboost_extended'),key=lambda k:validation[k]['macro_f1'])
    # Freeze selection before accessing test outcomes. 2024 already examined in prior milestones.
    for name,cols in configs.items():
        x,cats=features(train,cols);xt,_=features(test,cols);m=model(name,x,cats,y);results[name]=assess(name,m,xt,yt)
    return {'schema':'adip.external_severity.v5.ablation','validation':validation,'selected_on_validation':selected,'models':results,'extra_source_fields':extras,'extended_feature_names':list(features(train,extras)[0]),'fit_rows':len(fit),'validation_rows':len(val),'limits':'Retrospective collision severity, not dispatch priority. 2024 previously examined; no fresh final test. Observational fields may be recorded after collision; class weighting can distort probabilities. Matched model ablation not directly comparable with V4 preprocessing. No production model changes.'}


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--data-dir',type=Path,default=Path(__file__).parent/'local-data');p.add_argument('--output',type=Path,default=Path(__file__).parent/'proof-output'/'benchmark-v5.json');p.add_argument('--jobs',type=int,default=4);a=p.parse_args()
    if a.output.exists():p.error('Output exists; preserve prior evidence or specify a new --output')
    tr=download(2023,a.data_dir);te=download(2024,a.data_dir);train=load_year(tr,2023);test=load_year(te,2024)
    report=evaluate(train,test,jobs=a.jobs);report.update(source_page=SOURCE,train={'year':2023,'rows':len(train),'sha256':digest(tr)},test={'year':2024,'rows':len(test),'sha256':digest(te)},target='Police-recorded collision severity',label_order=NAMES)
    a.output.parent.mkdir(parents=True,exist_ok=True)
    with a.output.open('x') as f:json.dump(report,f,indent=2,allow_nan=False)
    print('Saved',a.output,'selected:',report['selected_on_validation'])

if __name__=='__main__':main()
