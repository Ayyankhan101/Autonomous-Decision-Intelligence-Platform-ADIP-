"""Import OSM node topology for an isolated, bidirectional simulation.
No network request at server startup; download is an explicit CLI action.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import math
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from .routing import Graph, SPEEDS

OUTPUT = Path(__file__).parent / 'proof-output' / 'peshawar-road-network.json'
ENDPOINT = 'https://overpass-api.de/api/interpreter'
BOUNDS = '33.94,71.44,34.08,71.70'
QUERY = ('[out:json][timeout:90];way["highway"~"^(' + '|'.join(SPEEDS) + ')$"]('
         + BOUNDS + ');out body;>;out skel qt;')
MAX_BYTES = 70 * 1024 * 1024


def osm_ways(data):
    if not isinstance(data, dict) or data.get('remark') or not isinstance(data.get('elements'), list):
        raise ValueError('Incomplete or invalid Overpass response')
    nodes = {}
    for el in data['elements']:
        if el.get('type') != 'node': continue
        lat, lon = el['lat'], el['lon']
        if not all(isinstance(v,(float,int)) and not isinstance(v,bool) and math.isfinite(v) for v in (lat,lon)) or not (-90<=lat<=90 and -180<=lon<=180):
            raise ValueError('Invalid OSM node coordinate')
        p = ((lon-71.578)*95, -(lat-34.008)*95)
        if el['id'] in nodes and nodes[el['id']] != p: raise ValueError('Conflicting node ID')
        nodes[el['id']] = p
    out=[]; seen=set()
    for el in data['elements']:
        if el.get('type')!='way': continue
        tags=el.get('tags',{}); cls=tags.get('highway'); wid=el['id']
        if cls not in SPEEDS: continue
        # Exclude explicitly restricted roads; other restrictions are not modeled.
        if any(tags.get(k) in {'no','private'} for k in ('access','vehicle','motor_vehicle','motorcar')): continue
        if wid in seen: raise ValueError('Duplicate OSM way')
        seen.add(wid)
        refs=el.get('nodes',[])
        if len(refs)<2 or any(n not in nodes for n in refs): raise ValueError('Incomplete OSM way node references')
        for a,b in zip(refs,refs[1:]):
            pa,pb=nodes[a],nodes[b]
            if a==b or max(map(abs,(*pa,*pb)))>16: continue
            # Preserve every actual adjacent pair. Never bridge across clipped or missing nodes.
            out.append({'id':wid,'cls':cls,'pts':[pa,pb],'node_ids':[a,b]})
    if not out: raise ValueError('No usable roads in the extract')
    return out


def inspect(raw):
    data=json.loads(raw)
    g=Graph(osm_ways(data),hashlib.sha256(raw).hexdigest(),'osm_shared_node_ids')
    return {'source':'OpenStreetMap contributors (ODbL)','source_url':'https://www.openstreetmap.org/copyright',
            'graph_source':g.source_kind,'sha256':g.source_hash,'osm_timestamp':data.get('osm3s',{}).get('timestamp_osm_base'),
            **g.topology(),'limitations':'Bidirectional simulation; no real navigation, turn restrictions or verified travel times.'}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    m=p.add_mutually_exclusive_group(required=True);m.add_argument('--fetch',action='store_true');m.add_argument('--import-file',type=Path);m.add_argument('--inspect',action='store_true')
    p.add_argument('--output',type=Path,default=OUTPUT); a=p.parse_args()
    try:
        if a.inspect: raw=a.output.read_bytes()
        elif a.output.exists(): raise ValueError(f'Output exists: {a.output}. Use --inspect or a new --output path.')
        elif a.fetch:
            request=Request(ENDPOINT,data=urlencode({'data':QUERY}).encode(),headers={'User-Agent':'ADIP-research-simulation/5.0','Accept':'application/json'})
            with urlopen(request,timeout=120) as r: raw=r.read(MAX_BYTES+1)
        else: raw=a.import_file.read_bytes()
        if len(raw)>MAX_BYTES: raise ValueError('Road extract exceeds size limit')
        report=inspect(raw)
        if not a.inspect:
            a.output.parent.mkdir(parents=True,exist_ok=True)
            with a.output.open('xb') as f:f.write(raw)
        print(json.dumps({'file':str(a.output),**report},indent=2))
        return 0
    except (OSError, ValueError, KeyError, TypeError) as exc:
        p.exit(1,f'Road network: {exc}\nNo usable new extract installed.\n')

if __name__=='__main__':raise SystemExit(main())
