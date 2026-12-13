"""Read-only simulated routing over the existing UI road geometry.
Not navigation: no one-way, turn, access, grade-separation or live traffic data.
"""
from __future__ import annotations
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
import hashlib
import heapq
import json
import math

from .geography import CENTROIDS

SPEEDS = {'motorway': 60, 'trunk': 50, 'primary': 40, 'secondary': 30, 'tertiary': 25,
          'residential': 20, 'unclassified': 20, 'living_street': 10, 'service': 15,
          'motorway_link': 35, 'trunk_link': 30, 'primary_link': 25,
          'secondary_link': 20, 'tertiary_link': 20}
PRIMARY = {'accident': 'ambulance', 'fire': 'fire_truck', 'flood': 'flood_response_unit',
           'traffic_spike': 'traffic_management_unit'}
SCOPE = ('Simulation only; approximate bidirectional graph from existing UI road geometry; '
         'assumed speeds and congestion, not real ETA or road navigation. '
         'Road topology source is reported separately. No real dispatch.')
MAX_SNAP_KM = 1.5


def km(a, b):
    """Local equirectangular distance; x/z are the existing renderer's coordinates."""
    return math.hypot((a[0]-b[0])*111.32*math.cos(math.radians(34.008))/95,
                      (a[1]-b[1])*111.32/95)


def point(record):
    lat, lon = record.get('lat'), record.get('lon')
    if lat is None and lon is None:
        coords = CENTROIDS.get(record.get('zone'))
        if coords is None: return None, 'missing'
        lat, lon = coords
        source = 'synthetic_zone_centroid'
    elif lat is None or lon is None:
        return None, 'missing'
    else:
        source = 'snapshot_coordinates'
    if not all(isinstance(x, (int,float)) and not isinstance(x,bool) and math.isfinite(x) for x in (lat,lon)):
        return None, 'invalid'
    x,z = (lon-71.578)*95, -(lat-34.008)*95
    if abs(x)>16 or abs(z)>16: return None, 'outside_simulation_extent'
    return (x,z), source


@dataclass(frozen=True)
class Edge:
    to: int
    distance: float
    speed: float
    way: int


class Graph:
    def __init__(self, ways, source_hash='fixture', source_kind='rounded_visual_geometry'):
        self.nodes=[]; self.adj=[]; self.source_hash=source_hash; self.way_ids=set(); self.source_kind=source_kind
        # Source node IDs when present; legacy visual geometry uses exact rounded points.
        index={}
        for way in ways:
            wid=way['id']; speed=SPEEDS[way['cls']]; self.way_ids.add(wid)
            ids=[]
            keys=way.get('node_ids')
            if keys is not None and len(keys)!=len(way['pts']): raise ValueError('Node ID/point mismatch')
            for j,raw in enumerate(way['pts']):
                p=tuple(float(x) for x in raw)
                if len(p)!=2 or not all(math.isfinite(x) and abs(x)<=16.01 for x in p):
                    raise ValueError('Malformed road vertex')
                key=keys[j] if keys is not None else p
                if key not in index:
                    index[key]=len(self.nodes);self.nodes.append(p);self.adj.append([])
                elif self.nodes[index[key]]!=p: raise ValueError('Conflicting coordinates for node ID')
                ids.append(index[key])
            for a,b in zip(ids,ids[1:]):
                if a==b: continue
                d=km(self.nodes[a],self.nodes[b]);self.adj[a].append(Edge(b,d,speed,wid));self.adj[b].append(Edge(a,d,speed,wid))
        if not self.nodes: raise ValueError('Empty road graph')

    @lru_cache(maxsize=1)
    def topology(self):
        seen=set(); sizes=[]
        for start in range(len(self.nodes)):
            if start in seen: continue
            stack=[start]; seen.add(start); count=0
            while stack:
                u=stack.pop(); count+=1
                for edge in self.adj[u]:
                    if edge.to not in seen: seen.add(edge.to); stack.append(edge.to)
            sizes.append(count)
        return {'nodes':len(self.nodes),'ways':len(self.way_ids),'components':len(sizes),
                'largest_component_nodes':max(sizes),'largest_component_fraction':max(sizes)/len(self.nodes),
                'largest_components':sorted(sizes,reverse=True)[:10]}

    def nearest(self,p):
        i=min(range(len(self.nodes)), key=lambda n: (km(p,self.nodes[n]),n))
        return i,km(p,self.nodes[i])

    def route(self, start, end, congestion=1.0, closed=()):
        if not math.isfinite(congestion) or not 1 <= congestion <= 4:
            raise ValueError('Congestion multiplier must be between 1 and 4')
        closed=set(closed)
        if not closed <= self.way_ids: raise ValueError('Unknown closed road ID')
        a,sa=self.nearest(start); b,sb=self.nearest(end)
        if max(sa,sb)>MAX_SNAP_KM: return {'status':'snap_too_far','start_snap_km':sa,'end_snap_km':sb}
        dist={a:0.0}; parent={}; queue=[(0.0,a)]
        while queue:
            cost,u=heapq.heappop(queue)
            if cost!=dist[u]: continue
            if u==b: break
            for e in self.adj[u]:
                if e.way in closed: continue
                # Assumed congestion affects local roads more than trunk roads.
                factor=1+(congestion-1)*(1.0 if e.speed<=40 else 0.5)
                new=cost+60*e.distance/e.speed*factor
                if new<dist.get(e.to,math.inf):
                    dist[e.to]=new;parent[e.to]=(u,e);heapq.heappush(queue,(new,e.to))
        if b not in dist: return {'status':'disconnected','start_snap_km':sa,'end_snap_km':sb}
        nodes=[b]; edges=[]; u=b
        while u!=a:
            u,e=parent[u];edges.append(e);nodes.append(u)
        nodes.reverse();edges.reverse()
        return {'status':'ok','road_minutes':dist[b], 'estimated_minutes':dist[b]+60*(sa+sb)/15*congestion,
                'road_km':sum(e.distance for e in edges),'connector_km':sa+sb,
                'start_snap_km':sa,'end_snap_km':sb,'path':[self.nodes[n] for n in nodes],
                'connectors':[ [start,self.nodes[a]], [self.nodes[b],end] ],'way_ids':list(dict.fromkeys(e.way for e in edges))}


@lru_cache(maxsize=2)
def load_graph(path):
    raw=Path(path).read_bytes();s=raw.decode('utf-8')
    if Path(path).suffix=='.json':
        from .road_network import osm_ways
        return Graph(osm_ways(json.loads(s)),hashlib.sha256(raw).hexdigest(),'osm_shared_node_ids')
    marker='export const PESHAWAR_ROADS: RoadWay[] = '
    ways,_=json.JSONDecoder().raw_decode(s.split(marker,1)[1].lstrip())
    return Graph(ways,hashlib.sha256(raw).hexdigest())


def plan(snapshot, incident_id, graph, congestion=1.0, closed=()):
    if not math.isfinite(congestion) or not 1<=congestion<=4: raise ValueError('Invalid congestion')
    if not set(closed)<=graph.way_ids: raise ValueError('Unknown closed road ID')
    incidents=snapshot['incidents']['incidents']; resources=snapshot['resources']['resources']
    incident=next((i for i in incidents if i['incident_id']==incident_id),None)
    if incident is None: raise KeyError('Unknown incident')
    decisions=[d for d in snapshot['decisions']['decisions'] if d['incident_id']==incident_id]
    decision=decisions[-1] if decisions else None
    target,source=point(incident)
    required=PRIMARY.get(incident['incident_type'])
    result={'scope':SCOPE,'graph_sha256':graph.source_hash,'graph_nodes':len(graph.nodes),'graph_source':graph.source_kind,'graph_topology':graph.topology(),'incident_id':incident_id,
            'decision_id':decision.get('decision_id') if decision else None,'decision_state':decision.get('state') if decision else None,
            'required_primary_type':required,'congestion':congestion,'closed_way_ids':sorted(set(closed)),
            'target':target,'target_source':source,'candidates':[],'existing_assignments':[], 'excluded':[],
            'best_preview':None,'baseline_local_first':None,'baseline_savings_minutes':None,'status':'unavailable'}
    if (target is None or not required or incident.get('validation_status')!='valid' or incident.get('lifecycle')=='resolved'
        or not decision or decision.get('state')=='REJECTED_INPUT'):
        result['reason']='Incident not eligible for a routing preview';return result
    for r in resources:
        rid=r['resource_id']; assigned=r.get('assigned_incident_id')==incident_id and r['status'] in ('assigned','busy')
        if not assigned and (r['status']!='available' or r.get('assigned_incident_id') is not None or r['type']!=required):
            result['excluded'].append({'resource_id':rid,'reason':'not_available_or_not_primary_compatible'});continue
        p,src=point(r)
        row={'resource_id':rid,'type':r['type'],'zone':r['zone'],'status':r['status'],'location_source':src,
             'route':graph.route(p,target,congestion,closed) if p is not None else {'status':'location_unavailable'}}
        result['existing_assignments' if assigned else 'candidates'].append(row)
    candidates=result['candidates']; candidates.sort(key=lambda r:(r['route'].get('estimated_minutes',math.inf),r['resource_id']))
    reachable=[r for r in candidates if r['route']['status']=='ok']
    # Compare local-first for the same primary resource type, not the entire policy allocator.
    if candidates:
        baseline=min(candidates,key=lambda r:(r['zone']!=incident['zone'],r['resource_id']))
        result['baseline_local_first']=baseline['resource_id']
    if result['existing_assignments']:
        result['status']='already_assigned';result['reason']='Existing audited assignments preserved; no new recommendation.'
    elif decision.get('priority')=='LOW':
        result['status']='low_priority';result['reason']='Existing low-priority policy makes no automatic allocation.'
    elif reachable:
        best=reachable[0];result['best_preview']=best['resource_id'];result['status']='preview_only'
        if baseline['route']['status']=='ok':result['baseline_savings_minutes']=baseline['route']['estimated_minutes']-best['route']['estimated_minutes']
    else: result['reason']='No available compatible unit with a connected route'
    return result


def summarize(plans):
    comparable=[p for p in plans if p['status']=='preview_only' and p['baseline_savings_minutes'] is not None]
    candidates=[c for p in plans for c in p['candidates']]
    return {'incidents':len(plans),'previewable':sum(p['status']=='preview_only' for p in plans),
            'existing_assignments':sum(len(p['existing_assignments']) for p in plans),
            'candidate_routes':len(candidates),'route_outcomes':{status:sum(c['route']['status']==status for c in candidates) for status in sorted({c['route']['status'] for c in candidates})},'connected_candidates':sum(c['route']['status']=='ok' for c in candidates),
            'comparable_incidents':len(comparable),'mean_simulated_savings_minutes':
                sum(p['baseline_savings_minutes'] for p in comparable)/len(comparable) if comparable else None}


def main():
    import argparse
    from urllib.request import urlopen
    from urllib.parse import urlencode
    parser=argparse.ArgumentParser(description='Read-only route experiment against the running local simulation')
    parser.add_argument('--port',type=int,default=8213);parser.add_argument('--congestion',type=float,default=1.0)
    parser.add_argument('--output',type=Path,default=Path(__file__).parent/'proof-output/route-preview.json')
    a=parser.parse_args()
    if not 1<=a.port<=65535 or not math.isfinite(a.congestion) or not 1<=a.congestion<=4:parser.error('Invalid port or congestion')
    def get(path):
        with urlopen(f'http://127.0.0.1:{a.port}'+path,timeout=30) as response:return json.load(response)
    before=get('/state')['snapshot'];plans=[]
    for i in before['incidents']['incidents']:
        plans.append(get('/route-plan?'+urlencode({'incident_id':i['incident_id'],'congestion':a.congestion})))
    after=get('/state')['snapshot'];stable=before==after
    report={'schema':'adip.routing.preview.v1','scope':SCOPE,'dashboard_snapshot_unchanged':stable,
            'snapshot_sha256':hashlib.sha256(json.dumps(before,sort_keys=True,separators=(',',':')).encode()).hexdigest(),
            'graph_source':plans[0].get('graph_source') if plans else None,
            'graph_topology':plans[0].get('graph_topology') if plans else None,
            'summary':summarize(plans),'plans':plans}
    a.output.parent.mkdir(parents=True,exist_ok=True)
    with a.output.open('x') as f:json.dump(report,f,indent=2,allow_nan=False)
    print(json.dumps({'dashboard_snapshot_unchanged':stable,'graph_source':report['graph_source'],'graph_topology':report['graph_topology'],**report['summary'],'output':str(a.output)},indent=2))
    return 0 if stable else 1


if __name__=='__main__':raise SystemExit(main())
