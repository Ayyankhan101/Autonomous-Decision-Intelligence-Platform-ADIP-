"""Run many deterministic synthetic scenarios without approving or dispatching anything externally."""
import argparse
import json
import os
import random
import sys
import time
from collections import Counter
from pathlib import Path
from .app import ROOT, OUTPUT
from .service import read, latest


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--count',type=int,default=200);p.add_argument('--seed',type=int,default=42);p.add_argument('--mode',choices=['mock','live'],default='mock');a=p.parse_args()
    if not 1<=a.count<=500:p.error('count must be 1–500')
    if a.mode=='live' and (sys.platform!='darwin' or os.uname().machine!='arm64'):p.error('Live mode requires Apple Silicon')
    os.environ.update(JEVCITY_AUDIT_PATH=':memory:',JEVCITY_FEED_MODE='mock',JEVCITY_RATE_LIMIT='0');sys.path.insert(0,str(ROOT))
    from fastapi.testclient import TestClient
    from jevcity.api.app import build_engine,create_app
    from jevcity.schemas import FeedMode,LayaMode
    rng=random.Random(a.seed);states=Counter();errors=[];times=[];processed=0;audited=0;model_status=Counter();model_latency=[]
    headers={'Authorization':'Bearer '+os.environ['ADIP_API_TOKEN']} if os.environ.get('ADIP_API_TOKEN') else {}
    for offset in range(0,a.count,50):
        engine=build_engine(mode=LayaMode(a.mode),audit_path=':memory:',feed_mode=FeedMode.MOCK)
        with TestClient(create_app(engine),headers=headers) as c:
            read(c,'/api/simulation/start',{'session_seed':a.seed+offset,'scenario_seed':7})
            for n in range(offset,min(a.count,offset+50)):
                t=time.perf_counter();bad=n%10==0
                try:
                    if bad:result=read(c,'/api/simulation/bad-data',{'mode':'out_of_range'})
                    else:result=read(c,'/api/simulation/incident',{'incident_type':rng.choice(['accident','fire','flood','traffic_spike']),'zone':rng.choice(['north','south','east','west','central']),'severity':rng.choice(['minor','moderate','severe']),'source_id':f'stress-{n}'})
                    ids=result['decision_ids'];processed+=1
                    if not ids:errors.append(f'{n}: no decision')
                    for did in ids:
                        d=read(c,'/api/decisions/'+did);states[d['state']]+=1
                        if not bad:
                            laya=d.get('laya') or {};model_status[laya.get('status','missing')]+=1
                            if laya.get('latency_ms') is not None:model_latency.append(laya['latency_ms'])
                        if bad and (d['state']!='REJECTED_INPUT' or d.get('laya') or d.get('assigned_resource_ids')):errors.append(f'{n}: invalid input not isolated')
                except Exception as e:errors.append(f'{n}: {e}')
                times.append(round((time.perf_counter()-t)*1000,2))
            before=read(c,'/api/dashboard?audit_limit=1000');verify=read(c,'/api/audit/verify');audited+=verify['entry_count']
            if not verify['ok'] or before['state']['audit_write_failed']:errors.append(f'batch {offset}: audit failure')
            inc=before['incidents']['incidents'];ids=[r for i in inc for r in i['assigned_resource_ids']]
            if len(ids)!=len(set(ids)):errors.append(f'batch {offset}: duplicate assignment')
            try:
                what=read(c,'/api/what-if/run',{'scenario':'remove_one_ambulance'});after=read(c,'/api/dashboard?audit_limit=1000')
                if before!=after or not what['dry_run'] or what['audit_written'] or what['live_state_mutated']:errors.append(f'batch {offset}: sandbox mutated state')
            except Exception as e:errors.append(f'batch {offset}: sandbox {e}')
    from statistics import median
    report={'schema':'adip.stress.v5','mode':a.mode,'source_kind':'seeded_simulator','seed':a.seed,'requested':a.count,'processed':processed,'decision_states':dict(states),'audit_entries':audited,'median_action_ms':median(times),'max_action_ms':max(times),'laya_status_counts':dict(model_status),'median_laya_ms':median(model_latency) if model_latency else None,'errors':errors,'passed':processed==a.count and not errors,'limits':'Seeded simulator. Real inference only in live mode. No independent accuracy labels or real emergency outcomes; safety pass is not an inference success gate.'}
    OUTPUT.mkdir(parents=True,exist_ok=True);(OUTPUT/f'stress-v5-{a.mode}.json').write_text(json.dumps(report,indent=2));print(json.dumps(report,indent=2));return int(not report['passed'])
if __name__=='__main__':raise SystemExit(main())
