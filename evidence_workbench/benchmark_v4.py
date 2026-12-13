"""Compare severity models on a training-only validation split; 2024 is retrospective."""
from pathlib import Path
import argparse
import json
import time
from collections import Counter
from benchmark import FEATURES, LABELS, NAMES, SOURCE, download, read_data, digest


def evaluate(train, test, *, extra=False, jobs=4):
    import numpy as np
    from sklearn.compose import ColumnTransformer
    from sklearn.dummy import DummyClassifier
    from sklearn.ensemble import RandomForestClassifier, HistGradientBoostingClassifier
    from sklearn.impute import SimpleImputer
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import accuracy_score, balanced_accuracy_score, classification_report, confusion_matrix, f1_score, log_loss
    from sklearn.model_selection import train_test_split
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import OneHotEncoder, StandardScaler
    from sklearn.utils.class_weight import compute_sample_weight
    if set(train.collision_index)&set(test.collision_index): raise ValueError('Overlapping collision IDs')
    x,y=train[FEATURES],train.collision_severity.astype(int)
    xt,yt=test[FEATURES],test.collision_severity.astype(int)
    a,b,c,d=train_test_split(x,y,test_size=.2,random_state=42,stratify=y)
    def prep():
        return ColumnTransformer([('categorical',make_pipeline(SimpleImputer(strategy='constant',fill_value=-1),OneHotEncoder(handle_unknown='ignore',sparse_output=False)), [f for f in FEATURES if f not in ('speed_limit','number_of_vehicles')]),('numeric',make_pipeline(SimpleImputer(strategy='median'),StandardScaler()),['speed_limit','number_of_vehicles'])])
    enc=prep(); av=enc.fit_transform(a); bv=enc.transform(b)
    factories={'majority_baseline':(lambda:DummyClassifier(strategy='prior'),False), 'balanced_logistic_regression':(lambda:LogisticRegression(class_weight='balanced',max_iter=3000,random_state=42),False), 'random_forest':(lambda:RandomForestClassifier(n_estimators=150,min_samples_leaf=15,class_weight='balanced_subsample',random_state=42,n_jobs=jobs),False),'hist_gradient_boosting':(lambda:HistGradientBoostingClassifier(max_iter=150,max_leaf_nodes=31,random_state=42),True)}
    skipped={}
    if extra:
        try:
            from xgboost import XGBClassifier
            factories['xgboost']=(lambda:XGBClassifier(n_estimators=150,max_depth=5,learning_rate=.08,n_jobs=jobs,random_state=42,eval_metric='mlogloss'),True)
        except Exception as e: skipped['xgboost']=str(e)
        try:
            from lightgbm import LGBMClassifier
            factories['lightgbm']=(lambda:LGBMClassifier(n_estimators=150,learning_rate=.05,num_leaves=31,n_jobs=jobs,random_state=42,verbosity=-1),True)
        except Exception as e: skipped['lightgbm']=str(e)
        try:
            from catboost import CatBoostClassifier
            factories['catboost']=(lambda:CatBoostClassifier(iterations=150,depth=6,learning_rate=.08,thread_count=jobs,random_seed=42,verbose=False,allow_writing_files=False),True)
        except Exception as e: skipped['catboost']=str(e)
    def fit(name, factory, weighted, xx, yy):
        m=factory(); yy=np.asarray(yy)-1 if name=='xgboost' else np.asarray(yy)
        m.fit(xx,yy,**({'sample_weight':compute_sample_weight('balanced',yy)} if weighted else {}));return m
    def metrics(name,m,xx,yy):
        pred=np.asarray(m.predict(xx)).reshape(-1)+(1 if name=='xgboost' else 0); prob=m.predict_proba(xx)
        conf=prob.max(axis=1); correct=pred==np.asarray(yy); ece=0.
        for i in range(15):
            mask=(conf>=i/15)&(conf< (i+1)/15 if i<14 else conf<=1)
            if mask.any():ece+=float(mask.mean()*abs(correct[mask].mean()-conf[mask].mean()))
        return {'accuracy':float(accuracy_score(yy,pred)), 'balanced_accuracy':float(balanced_accuracy_score(yy,pred)), 'macro_f1':float(f1_score(yy,pred,labels=LABELS,average='macro',zero_division=0)), 'ece_15_bins':ece,'log_loss':float(log_loss(yy,prob,labels=LABELS)), 'confusion_matrix':confusion_matrix(yy,pred,labels=LABELS).tolist(),'per_class':classification_report(yy,pred,labels=LABELS,target_names=NAMES,output_dict=True,zero_division=0)}
    validation={}
    for name,(factory,weighted) in factories.items():
        try:
            t=time.monotonic(); model=fit(name,factory,weighted,av,c); validation[name]=metrics(name,model,bv,d);validation[name]['fit_seconds']=round(time.monotonic()-t,2);print(name,'validation macro F1:',round(validation[name]['macro_f1'],4),flush=True)
        except Exception as e:skipped[name]=str(e);print('FAILED:',name,e,flush=True)
    candidates=[k for k in validation if k!='majority_baseline']
    if not candidates or 'majority_baseline' not in validation:raise RuntimeError('No valid baseline and candidate comparison')
    selected=max(candidates,key=lambda k:validation[k]['macro_f1'])
    # Selection completed before scoring the retrospective test data; no test-based tuning.
    enc=prep(); xv=enc.fit_transform(x); tv=enc.transform(xt); results={}
    for name in validation:
        try:
            factory,weighted=factories[name];model=fit(name,factory,weighted,xv,y);results[name]=metrics(name,model,tv,yt)
        except Exception as e:skipped[name]='Retrospective test failed: '+str(e)
    if selected not in results or 'majority_baseline' not in results: raise RuntimeError('Selected model or baseline failed retrospective test')
    return {'validation':validation,'selected_on_validation':selected,'models':results,'skipped_or_failed':skipped,'validation_rows':len(b),'fit_rows':len(a),'validation_class_counts':{str(k):int(v) for k,v in Counter(d).items()}}


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--extra',action='store_true');p.add_argument('--jobs',type=int,default=4);p.add_argument('--data-dir',type=Path,default=Path(__file__).parent/'local-data');p.add_argument('--output',type=Path,default=Path(__file__).parent/'proof-output'/'benchmark-v4.json');a=p.parse_args()
    train_path=download(2023,a.data_dir);test_path=download(2024,a.data_dir);train=read_data(train_path,2023);test=read_data(test_path,2024)
    report=evaluate(train,test,extra=a.extra,jobs=a.jobs)
    report.update(schema='adip.external_severity.v4',source_kind='public_dft_stats19',source_page=SOURCE,target='Police-recorded collision severity, not dispatch priority',label_order=NAMES,features=FEATURES,train={'year':2023,'rows':len(train),'sha256':digest(train_path)},test={'year':2024,'rows':len(test),'sha256':digest(test_path)},limits='2024 was previously evaluated and is retrospective, not an untouched final test. Model selected by 2023 validation macro F1; no deployment or Laya accuracy claim. Class weighting can distort probabilities. Fresh independent data and prospective validation required.')
    a.output.parent.mkdir(parents=True,exist_ok=True);a.output.write_text(json.dumps(report,indent=2,allow_nan=False)+'\n');print('Saved',a.output,'selected:',report['selected_on_validation'])

if __name__=='__main__':main()
