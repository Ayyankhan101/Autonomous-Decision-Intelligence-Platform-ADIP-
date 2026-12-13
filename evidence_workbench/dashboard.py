"""Summaries of explicitly named local research files; no model or state mutation."""
from pathlib import Path
import json
import math

REPORTS = (
    ('Road routing / normal', 'route-normal-v4.json', 'routing'),
    ('Road routing / severe', 'route-heavy-v4.json', 'routing'),
    ('External severity benchmark', 'benchmark-v5.json', 'benchmark'),
    ('Hybrid intelligence / AI proxy labels', 'intelligence-m2b-ai/hybrid-evaluation.json', 'hybrid'),
    ('Laya evaluation / reviewer consensus', 'intelligence-m2/evaluation.json', 'intelligence'),
    ('Mock stress test', 'stress-v5-mock.json', 'stress'),
    ('Live inference stress test', 'stress-v5-live.json', 'stress'),
)
LIMIT = 24 * 1024 * 1024

def number(x):
    return x if isinstance(x, (float, int)) and not isinstance(x, bool) and math.isfinite(x) else None

def metric(label, value, unit=''):
    return {'label': label, 'value': number(value) if not isinstance(value, str) else value, 'unit': unit}

def extract(kind, data):
    if kind == 'routing':
        s = data['summary']; topo = data.get('graph_topology') or {}
        return [metric('Connected candidates', s['connected_candidates']), metric('All candidates', s['candidate_routes']), metric('Comparable incidents', s['comparable_incidents']), metric('Mean estimated savings', s.get('mean_simulated_savings_minutes'), 'min'), metric('Largest component', topo.get('largest_component_fraction'), 'fraction'), metric('Snapshot unchanged', str(data.get('dashboard_snapshot_unchanged') is True).lower())], 'Simulation estimates only; not observed response time.'
    if kind == 'benchmark':
        selected = data['selected_on_validation']; result = data.get('models', {}).get(selected, {})
        return [metric('Selected on validation', selected), metric('Validation macro F1', data['validation'][selected].get('macro_f1'), 'fraction'), metric('Retrospective macro F1', result.get('macro_f1'), 'fraction'), metric('Balanced accuracy', result.get('balanced_accuracy'), 'fraction')], 'Police-recorded collision severity, not dispatch priority. Previously examined retrospective test; no promotion.'
    if kind == 'hybrid':
        t = data['test']; p=t['priority']['selected']; r=t['resource']['selected']; h=t['review']['selected']
        return [metric('Priority agreement', p.get('accuracy'), 'fraction'), metric('Priority cases', p.get('n')), metric('Critical missed', p.get('critical_missed')), metric('Resource agreement', r.get('accuracy'), 'fraction'), metric('Review agreement', h.get('accuracy'), 'fraction'), metric('Review misses', h.get('review_required_missed_or_missing'))], 'Synthetic cases; two AI proxy rubrics, not independent human experts. Agreement is not field accuracy.'
    if kind == 'intelligence':
        return [metric('Schema', data.get('schema')), metric('Checkpoint', data.get('checkpoint'))], 'Synthetic reviewer-consensus evaluation; reviewer independence and credentials unverified.'
    if kind == 'stress':
        return [metric('Requested', data.get('requested')), metric('Processed', data.get('processed')), metric('Result', str(data.get('passed') is True).lower())], 'Seeded simulation; live means model inference, not live incident data.'
    raise ValueError('Unknown report kind')

def research_summary(output):
    root=Path(output).resolve(); reports=[]
    for title,name,kind in REPORTS:
        row={'title':title,'file':name,'status':'missing','metrics':[]}
        p=root/name
        try:
            if not p.is_file():
                reports.append(row);continue
            if not p.resolve().is_relative_to(root) or p.stat().st_size > LIMIT:raise ValueError('Invalid report path or size')
            data=json.loads(p.read_text())
            if not isinstance(data,dict):raise ValueError('Invalid report')
            row['metrics'],row['limits']=extract(kind,data);row['status']='available'
        except (OSError,ValueError,KeyError,TypeError,AttributeError,OverflowError):
            row['status']='unreadable';row['metrics']=[]
        reports.append(row)
    return {'scope':'Local research reports, read-only; not production evidence.', 'reports':reports, 'performance': performance_summary(root)}


PERFORMANCE_REPORTS = (
    ('perf-scale-mock.json', 'scale', 'mock'),
    ('perf-scale-live.json', 'scale', 'live'),
    ('perf-routing.json', 'routing', None),
    ('perf-contention-live.json', 'contention', 'live'),
)

def nonnegative(value):
    v = number(value)
    return v if v is not None and v >= 0 else None

def timings(data):
    if not isinstance(data, dict): data = {}
    return {k: nonnegative(data.get(k)) for k in ('n', 'median_ms', 'p95_ms', 'p99_ms', 'max_ms')}

def outcome(value):
    return value if value in ('passed', 'failed', 'incomplete') else 'unknown'

def performance_summary(root):
    """Only known report files and bounded numeric summaries; never runs experiments."""
    reports = []
    for name, suite, mode in PERFORMANCE_REPORTS:
        row = {'file': name, 'suite': suite, 'mode': mode, 'status': 'missing', 'runs': []}
        p = root / name
        try:
            if not p.is_file():
                reports.append(row); continue
            if not p.resolve().is_relative_to(root) or p.stat().st_size > LIMIT:
                raise ValueError('Invalid report path or size')
            data = json.loads(p.read_text())
            if (data.get('schema') != 'adip.performance.v1' or data.get('suite') != suite
                    or (mode and data.get('mode') != mode) or not isinstance(data.get('runs'), list)
                    or len(data['runs']) > 20):
                raise ValueError('Unexpected performance report')
            for run in data['runs']:
                result = {'status': outcome(run.get('status')), 'seed': nonnegative(run.get('seed'))}
                if suite == 'scale':
                    result.update(requested=nonnegative(run.get('requested')), processed=nonnegative(run.get('processed')),
                                  latency=timings(run.get('latency')), inputs_per_second=nonnegative(run.get('inputs_per_second')),
                                  peak_process_rss_mib=nonnegative(run.get('peak_process_rss_mib')))
                elif suite == 'routing':
                    lat = run.get('latency') or {}
                    result.update(queries=nonnegative(run.get('queries')), closure_disconnections=nonnegative(run.get('closure_disconnections')),
                                  conditions={k: timings(lat.get(k)) for k in ('normal','heavy','closure')})
                else:
                    result['workers'] = nonnegative(run.get('workers'))
                    for key in ('duplicate_race','distinct_race'):
                        race = run.get(key)
                        result[key] = ({'latency': timings(race.get('latency')), **{k: nonnegative(race.get(k)) for k in ('requests','successes','conflicts')}} if isinstance(race, dict) else None)
                row['runs'].append(result)
            row.update(status='available', outcome=outcome(data.get('status')))
        except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError):
            row.update(status='unreadable', runs=[])
        reports.append(row)
    return reports
