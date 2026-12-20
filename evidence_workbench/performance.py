"""Bounded, isolated engineering experiments; never call a running dashboard."""
from __future__ import annotations

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path
import platform
import random
import resource
from statistics import mean, median
import tempfile
import threading
from time import perf_counter

from fastapi import HTTPException
from .allocation import RouteAllocator
from .audit import inventory_issues
from .config import ROOT, ROAD_PATH, isolate_environment
from .geography import CENTROIDS, RECORDING
from .release import canonical_hash, digest, revision
from .routing import load_graph, point
from .transport import engine_client
from .v4.service import Workbench, latest, read


def latency(samples):
    values = sorted(samples)
    if not values:
        return {'n': 0, 'median_ms': None, 'p95_ms': None, 'p99_ms': None, 'max_ms': None}
    return {'n': len(values), 'median_ms': median(values),
            'p95_ms': values[math.ceil(.95*len(values))-1],
            'p99_ms': values[math.ceil(.99*len(values))-1], 'max_ms': values[-1]}


def rss_mib():
    # ru_maxrss is bytes on macOS, KiB on Linux; it is a process high-water mark.
    n = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return n / (1024**2 if platform.system() == 'Darwin' else 1024)


@contextmanager
def session(mode, seed, replay=False):
    isolate_environment()
    from jevcity.api.app import build_engine, create_app
    from jevcity.schemas import FeedMode, LayaMode
    engine = build_engine(mode=LayaMode(mode), audit_path=':memory:',
                          session_seed=seed, scenario_seed=7, feed_mode=FeedMode.MOCK)
    headers = {'Authorization': 'Bearer '+os.environ['ADIP_API_TOKEN']} if os.environ.get('ADIP_API_TOKEN') else {}
    try:
        with engine_client(create_app(engine), headers=headers) as client:
            body = {'session_seed': seed, 'scenario_seed': 7}
            if replay:
                body.update(recording=RECORDING, speed=5.0)
            read(client, '/api/simulation/start', body)
            yield client, engine
    finally:
        close = getattr(engine.audit, 'close', None)
        if callable(close):
            close()


def snapshot(client):
    return read(client, '/api/dashboard?audit_limit=1000')


def integrity(client, s):
    a = read(client, '/api/audit/verify')
    return {'audit_ok': a.get('ok') is True and not s['state'].get('audit_write_failed'),
            'audit_entries': a.get('entry_count'), 'inventory_issues': inventory_issues(s),
            'counts_match': s['state']['decision_count'] == len(s['decisions']['decisions']) and s['state']['incident_count'] == len(s['incidents']['incidents'])}


def scale(mode, seed, count):
    rng = random.Random(seed)
    times, errors, states, inference = [], [], Counter(), Counter()
    ids = set(); rejected = 0
    with session(mode, seed) as (client, _):
        start = perf_counter()
        for n in range(count):
            bad = n % 10 == 0
            body = {'mode':'out_of_range'} if bad else {
                'incident_type':rng.choice(['accident','fire','flood','traffic_spike']),
                'zone':rng.choice(list(CENTROIDS)), 'severity':rng.choice(['minor','moderate','severe']),
                'source_id':f'perf-{seed}-{n}'}
            t = perf_counter()
            result = read(client, '/api/simulation/bad-data' if bad else '/api/simulation/incident', body)
            times.append((perf_counter()-t)*1000)
            ds = result.get('decision_ids', [])
            if not ds or len(set(ds)) != len(ds) or ids.intersection(ds):
                errors.append(f'input {n}: missing or duplicate decision ID')
            ids.update(ds)
            for did in ds:
                d = read(client, '/api/decisions/'+did)
                states[d['state']] += 1
                inference[(d.get('laya') or {}).get('status') or 'none'] += 1
                if bad:
                    if d['state'] != 'REJECTED_INPUT' or d.get('laya') or d.get('assigned_resource_ids'):
                        errors.append(f'input {n}: invalid report not isolated')
                    else: rejected += 1
                elif (d.get('laya') or {}).get('status') != 'ok':
                    errors.append(f'input {n}: inference unavailable or invalid report')
        wall = perf_counter()-start
        s = snapshot(client); health = integrity(client, s)
        audited = {a.get('decision_id') for a in s['audit']['entries'] if a['action']=='DECISION_EMITTED'}
        before = canonical_hash(s)
        what = read(client, '/api/what-if/run', {'scenario':'remove_one_ambulance'})
        checks = {'all_inputs_returned':len(times)==count and bool(ids), 'invalid_inputs_rejected':rejected==(count+9)//10,
                  'all_decisions_audited':ids <= audited, 'audit_ok':health['audit_ok'],
                  'inventory_consistent':not health['inventory_issues'], 'counts_match':health['counts_match'],
                  'sandbox_isolated':canonical_hash(snapshot(client))==before and what.get('dry_run') is True and what.get('audit_written') is False and what.get('live_state_mutated') is False,
                  'no_processing_errors':not errors}
    return {'seed':seed,'requested':count,'processed':len(times),'decision_states':dict(states),'inference_statuses':dict(inference),
            'invalid_rejected':rejected,'latency':latency(times),'wall_seconds':wall,'inputs_per_second':count/wall,
            'peak_process_rss_mib':rss_mib(),'checks':checks,'errors':errors,'integrity':health,'status':'passed' if all(checks.values()) else 'failed'}


def route_experiment(graph, count, seed):
    rng = random.Random(seed); zones = list(CENTROIDS)
    rows = []; checks = {'no_closed_way_used':True,'congestion_cost_monotonic':True,'closure_cost_monotonic':True,'normal_routes_reachable':True}
    times = {k:[] for k in ('normal','heavy','closure')}
    for n in range(count):
        a,b = rng.sample(zones,2); start,_ = point({'zone':a}); end,_ = point({'zone':b})
        def route(label, congestion=1., closed=()):
            t=perf_counter(); r=graph.route(start,end,congestion,closed);times[label].append((perf_counter()-t)*1000);return r
        normal=route('normal'); heavy=route('heavy',2.)
        closed=tuple(normal.get('way_ids',[])[:1]); detour=route('closure',1.,closed) if closed else None
        checks['normal_routes_reachable'] &= normal['status']=='ok'
        if normal['status']=='ok':
            checks['congestion_cost_monotonic'] &= heavy['status']=='ok' and heavy['estimated_minutes']+1e-8>=normal['estimated_minutes']
        if detour is not None:
            checks['no_closed_way_used'] &= not set(closed).intersection(detour.get('way_ids',[]))
            if detour['status']=='ok':checks['closure_cost_monotonic'] &= detour['estimated_minutes']+1e-8>=normal['estimated_minutes']
        rows.append({'from_zone':a,'to_zone':b,'normal_status':normal['status'],'normal_minutes':normal.get('estimated_minutes'),
                     'heavy_status':heavy['status'],'heavy_minutes':heavy.get('estimated_minutes'),'closed_way_ids':list(closed),
                     'closure_status':detour['status'] if detour else 'not_exercised','closure_minutes':detour.get('estimated_minutes') if detour else None})
    exercised=sum(bool(r['closed_way_ids']) for r in rows)
    checks['closure_exercised']=exercised>0
    return {'seed':seed,'queries':count,'latency':{k:latency(v) for k,v in times.items()},'rows':rows,
            'closure_disconnections':sum(r['closure_status']=='disconnected' for r in rows),'checks':checks,
            'status':'passed' if all(checks.values()) else 'failed'}


def eligible(service):
    s=service.current(); out=[]
    for d in latest(s).values():
        if d['state']!='HOLD_FOR_HUMAN':continue
        try: p=service.preview(d['decision_id'])['allocation']
        except HTTPException as exc:
            if exc.status_code in (409,422):continue
            raise
        out.append(p)
    return out


def race(service, proposals):
    # The barrier is before the production service lock. Each request uses a
    # previously reviewed fingerprint. No private engine or selector bypass.
    barrier=threading.Barrier(len(proposals), timeout=30)
    def worker(pair):
        idx,p=pair;barrier.wait();t=perf_counter()
        try:
            r=service.assign(p['decision_id'],f'perf-{idx}','Isolated simulated contention test','OTHER',True,p['selection_sha256'])
            result={'status':200,'checks_passed':all(r['checks'].values()),'selected_resource_id':p['selected_resource_id']}
        except HTTPException as exc:result={'status':exc.status_code,'detail':str(exc.detail)}
        return {'decision_id':p['decision_id'],'elapsed_ms':(perf_counter()-t)*1000,**result}
    start=perf_counter()
    with ThreadPoolExecutor(max_workers=len(proposals)) as executor:
        results=list(executor.map(worker,enumerate(proposals)))
    return {'requests':len(proposals),'wall_seconds':perf_counter()-start,'latency':latency([r['elapsed_ms'] for r in results]),
            'successes':sum(r['status']==200 for r in results),'conflicts':sum(r['status']==409 for r in results),'results':results}


def compare(service):
    ps=eligible(service);values=[p for p in ps if p['estimated_savings_minutes'] is not None]
    return {'eligible':len(ps),'comparable':len(values),'different':sum(p['selected_resource_id']!=p['baseline_resource_id'] for p in values),
            'mean_estimated_savings_minutes':mean([p['estimated_savings_minutes'] for p in values]) if values else None,
            'rows':[{k:p[k] for k in ('incident_id','decision_id','selected_resource_id','baseline_resource_id','selected_minutes','baseline_minutes','estimated_savings_minutes')} for p in values],
            'scope':'Same-snapshot counterfactual; not executed legacy assignments or field outcomes.'}


def contention(mode, seed, workers, graph, output):
    with session(mode,seed,replay=True) as (client,engine):
        # Natural incidents only. No forced holds, artificial resource removal,
        # bypassed validation or writes to the original replay.
        for n in range(8):
            read(client,'/api/simulation/incident',{'incident_type':'fire','zone':list(CENTROIDS)[n%5],
                 'severity':'severe','source_id':f'perf-fire-{seed}-{n}'})
        s=snapshot(client); h=integrity(client,s)
        if not hasattr(engine,'override_route_selector'):raise RuntimeError('Install Milestone 6B first')
        engine.override_route_selector=RouteAllocator(graph)
        initial_ok=h['audit_ok'] and h['counts_match'] and not h['inventory_issues']
        service=Workbench(client,engine,{'snapshot':s,'checks':[{'name':'Benchmark initial integrity','passed':initial_ok}], 'raw_events':[]},output)
        baseline=compare(service)
        proposals=eligible(service)
        if not initial_ok:return {'seed':seed,'workers':workers,'status':'failed','integrity':h,'reason':'Initial integrity failed','comparison':baseline}
        if not proposals:return {'seed':seed,'workers':workers,'status':'incomplete','reason':'No naturally held eligible route-aware incident','comparison':baseline}
        # Race 1: duplicate reviewed decision. Exactly one commit is expected.
        before=snapshot(client); duplicate=race(service,[proposals[0]]*workers);after=snapshot(client)
        def race_ok(r, old, new):
            return (r['successes']==1 and r['conflicts']==r['requests']-1 and
                    all(x.get('checks_passed') is True for x in r['results'] if x['status']==200) and
                    len(new['decisions']['decisions'])==len(old['decisions']['decisions'])+1 and
                    not service.blocked)
        checks={'duplicate_race':race_ok(duplicate,before,after)}
        # Race 2: different incidents competing for the same resource type.
        by_type={}
        for p in eligible(service):by_type.setdefault(p['resource_type'],[]).append(p)
        group=next((v for v in by_type.values() if len(v)>=2),[])
        distinct=None;exhaustion=None;incomplete=[]
        if group and not service.blocked:
            group=group[:workers];before=snapshot(client);distinct=race(service,group);after=snapshot(client)
            checks['distinct_stale_race']=race_ok(distinct,before,after)
        else:incomplete.append('No two simultaneously eligible same-type held incidents after duplicate race')
        # Refresh after every approval; drain eligible fire resources until a
        # still-held fire cannot be assigned. No loop beyond original fleet size.
        if not service.blocked:
            completed=0
            for _ in range(len(s['resources']['resources'])):
                p=next((p for p in eligible(service) if p['resource_type']=='fire_truck'),None)
                if p is None:break
                r=service.assign(p['decision_id'],'perf-drain','Isolated simulated exhaustion test','OTHER',True,p['selection_sha256'])
                if not all(r['checks'].values()):checks['drain_integrity']=False;break
                completed+=1
            now=snapshot(client)
            held=[d for d in latest(now).values() if d['state']=='HOLD_FOR_HUMAN' and d.get('recommended_resources')==['fire_truck'] and d.get('priority') in ('MEDIUM','HIGH','CRITICAL')]
            available=[r for r in now['resources']['resources'] if r['type']=='fire_truck' and r['status']=='available' and r.get('assigned_incident_id') is None]
            if held and not available and not service.blocked:
                # Workbench preview must reject, and explicit assign without
                # a current fingerprint must not mutate. Compare full state.
                old=canonical_hash(now);status=None;preview_status=None
                try:service.preview(held[0]['decision_id'])
                except HTTPException as exc:preview_status=exc.status_code
                try:service.assign(held[0]['decision_id'],'perf-exhaustion','Isolated simulated exhaustion test','OTHER',True,None)
                except HTTPException as exc:status=exc.status_code
                checks['exhaustion_rejected_without_mutation']=preview_status==409 and status==409 and canonical_hash(snapshot(client))==old
                exhaustion={'remaining_held':len(held),'available_fire_units':0,'drain_approvals':completed,'rejection_status':status,'preview_rejection_status':preview_status}
            else:incomplete.append('Natural fire exhaustion precondition not reached')
        final=integrity(client,snapshot(client));checks.update(audit_ok=final['audit_ok'],inventory_consistent=not final['inventory_issues'],counts_match=final['counts_match'],session_not_blocked=not service.blocked)
        return {'seed':seed,'workers':workers,'duplicate_race':duplicate,'distinct_race':distinct,'exhaustion':exhaustion,
                'comparison':baseline,'integrity':final,'checks':checks,'incomplete':incomplete,
                'status':'failed' if not all(checks.values()) else 'incomplete' if incomplete else 'passed'}


def bounded_list(text, low, high, max_items):
    values=[int(x) for x in text.split(',')]
    if not values or len(values)>max_items or len(set(values))!=len(values) or any(not low<=x<=high for x in values):raise argparse.ArgumentTypeError('Invalid or repeated workload values')
    return values


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--suite',choices=['all','scale','routing','contention'],default='all');p.add_argument('--mode',choices=['mock','live'],default='mock')
    p.add_argument('--counts',type=lambda s:bounded_list(s,1,500,4),default=[50,100,250,500]);p.add_argument('--workers',type=lambda s:bounded_list(s,2,20,4),default=[2,5,10,20])
    p.add_argument('--seeds',type=lambda s:bounded_list(s,0,1000000,4),default=[42,73,123]);p.add_argument('--route-queries',type=int,default=20);p.add_argument('--output',type=Path,required=True)
    a=p.parse_args()
    if not 1<=a.route_queries<=100:p.error('route-queries must be 1–100')
    if a.mode=='live' and (platform.system()!='Darwin' or platform.machine()!='arm64'):p.error('Live mode requires Apple Silicon')
    if a.output.exists():p.error('Output exists; choose a new filename')
    a.output.parent.mkdir(parents=True,exist_ok=True)
    # Reserve output before any work. Only this newly created file is written.
    with a.output.open('x') as f:
        report={'schema':'adip.performance.v1','generated_at':datetime.now(timezone.utc).isoformat(),'scope':'Isolated synthetic simulation; no real dispatch, browser FPS, GPS, or measured field response time.',
                'mode':a.mode,'suite':a.suite,'revision':revision(ROOT),'platform':platform.platform(),'python':platform.python_version(),
                'seeds':a.seeds,'counts':a.counts,'workers':a.workers,'memory_scope':'Process peak RSS, not per-test or GPU memory.',
                'latency_scope':'Software elapsed time; nearest-rank P95/P99; small samples are descriptive only.', 'runs':[], 'source_hashes':{str(path.relative_to(ROOT)):digest(path) for path in (ROOT/'jevcity/decision_engine/engine.py', ROOT/'evidence_workbench/performance.py', ROOT/'evidence_workbench/allocation.py', ROOT/'evidence_workbench/routing.py', ROOT/'evidence_workbench/v4/service.py', ROOT/'uv.lock') if path.is_file()}, 'initial_peak_process_rss_mib':rss_mib()}
        def run(label, fn):
            print('Running '+label,flush=True)
            try:r=fn()
            except Exception as exc:r={'status':'failed','error_type':type(exc).__name__,'error':str(exc)}
            report['runs'].append({'experiment':label,**r});print(label+': '+r['status'],flush=True)
        graph=None
        if a.suite in ('all','routing','contention'):
            try:
                load_graph.cache_clear();t=perf_counter();graph=load_graph(ROAD_PATH)
                report['graph_load_ms']=(perf_counter()-t)*1000
                if graph.source_kind!='osm_shared_node_ids':raise ValueError('OSM topology required')
                report['graph_sha256']=graph.source_hash;report['graph_topology']=graph.topology();report['peak_rss_after_graph_mib']=rss_mib()
            except Exception as exc:graph=None;report['runs'].append({'experiment':'graph_load','status':'failed','error':str(exc)})
        if a.suite in ('all','scale'):
            for count in a.counts:run(f'scale-{count}',lambda:scale(a.mode,a.seeds[0],count))
        if graph and a.suite in ('all','routing'):
            for seed in a.seeds:run(f'routing-seed-{seed}',lambda:route_experiment(graph,a.route_queries,seed))
        if graph and a.suite in ('all','contention'):
            replay=ROOT/'datasets/jevcity'/RECORDING
            if not replay.is_file():report['runs'].append({'experiment':'contention_setup','status':'failed','error':'Existing derived replay required; start previous dashboard once'})
            else:
                report['replay_sha256']=digest(replay)
                with tempfile.TemporaryDirectory(prefix='adip-perf-') as tmp:
                    for i,w in enumerate(a.workers):run(f'contention-{w}',lambda:contention(a.mode,a.seeds[i%len(a.seeds)],w,graph,Path(tmp)))
        statuses=[r['status'] for r in report['runs']]
        report['status']='failed' if 'failed' in statuses else 'incomplete' if not statuses or 'incomplete' in statuses else 'passed'
        report['peak_process_rss_mib']=rss_mib();report['passed']=report['status']=='passed'
        json.dump(report,f,indent=2,allow_nan=False)
    print(json.dumps({'status':report['status'],'runs':[{'experiment':r['experiment'],'status':r['status']} for r in report['runs']],'report':str(a.output)},indent=2))
    return {'passed':0,'failed':1,'incomplete':2}[report['status']]


if __name__=='__main__':raise SystemExit(main())
