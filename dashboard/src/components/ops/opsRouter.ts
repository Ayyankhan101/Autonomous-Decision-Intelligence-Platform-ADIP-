/**
 * Street routing for unit animation (D.4): merged junction snap, binary-heap
 * Dijkstra over a bidirectional weighted graph, cached results keyed on
 * 2-dp endpoints. Returns null on disconnected pairs.
 */
import { streets } from '../../data/streets';

export interface Pt {
  x: number;
  z: number;
}

const SNAP = 0.001;

export interface GraphEdge {
  to: number;
  w: number;
}

export interface Graph {
  nodes: Array<{ x: number; z: number; ids: Set<number> }>;
  adj: GraphEdge[][]; // [nodeIndex][{to, w}]
}

let cache: Map<string, Pt[] | null> | null = null;
let graph: Graph | null = null;

export function buildGraph(): Graph {
  if (graph) return graph;
  // snap endpoints
  const nodes: Graph['nodes'] = [];
  const idxOf = new Map<string, number>();
  const edges: Array<[number, number, number]> = [];
  const m = (x: number, z: number): number => {
    // spatial merge: search the 3×3-cell neighborhood for an existing node
    // within SNAP (raw cell-equality misses intersections whose endpoint
    // coordinates differ by rounding between ways)
    const cx = Math.round(x / SNAP);
    const cz = Math.round(z / SNAP);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const j = idxOf.get(`${cx + dx}:${cz + dz}`);
        if (j != null && Math.hypot(nodes[j].x - x, nodes[j].z - z) <= SNAP) return j;
      }
    }
    const i = nodes.length;
    nodes.push({ x, z, ids: new Set() });
    idxOf.set(`${cx}:${cz}`, i);
    return i;
  };
  for (const way of streets) {
    for (const [x, z] of way.pts) {
      const i = m(x, z);
      nodes[i].ids.add(way.id);
    }
    for (let i = 0; i + 1 < way.pts.length; i++) {
      const a = m(way.pts[i][0], way.pts[i][1]);
      const b = m(way.pts[i + 1][0], way.pts[i + 1][1]);
      const w = Math.hypot(nodes[b].x - nodes[a].x, nodes[b].z - nodes[a].z);
      if (w > 1e-6) edges.push([a, b, w]);
    }
  }
  const adj: Graph['adj'] = nodes.map(() => []);
  const push = (a: number, b: number, w: number) => {
    const list = adj[a];
    const last = list[list.length - 1];
    if (last && last.to === b && last.w <= w) return; // parallel way: keep cheapest
    list.push({ to: b, w });
  };
  for (const [a, b, w] of edges) {
    push(a, b, w);
    push(b, a, w);
  }
  graph = { nodes, adj };
  return graph;
}

// binary min-heap keyed on dist
class Heap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size() {
    return this.keys.length;
  }
  push(key: number, val: number) {
    const k = this.keys, v = this.vals;
    let i = k.length;
    k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= k[i]) break;
      [k[p], k[i]] = [k[i], k[p]];
      [v[p], v[i]] = [v[i], v[p]];
      i = p;
    }
  }
  pop(): { key: number; val: number } | null {
    const k = this.keys, v = this.vals;
    if (!k.length) return null;
    const top = { key: k[0], val: v[0] };
    const lk = k.pop() as number;
    const lv = v.pop() as number;
    if (k.length) {
      k[0] = lk; v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let s = i;
        if (l < k.length && k[l] < k[s]) s = l;
        if (r < k.length && k[r] < k[s]) s = r;
        if (s === i) break;
        [k[s], k[i]] = [k[i], k[s]];
        [v[s], v[i]] = [v[i], v[s]];
        i = s;
      }
    }
    return top;
  }
}

/** nearest node index to pt */
function nearest(g: Graph, p: Pt): number {
  let best = -1;
  let bd = Infinity;
  for (let i = 0; i < g.nodes.length; i++) {
    const d = Math.hypot(g.nodes[i].x - p.x, g.nodes[i].z - p.z);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

function route(g: Graph, from: Pt, to: Pt): Pt[] | null {
  const s = nearest(g, from);
  const e = nearest(g, to);
  if (s < 0 || e < 0) return null;
  if (s === e) return [{ x: from.x, z: from.z }, { x: to.x, z: to.z }];
  const dist = new Array<number>(g.nodes.length).fill(Infinity);
  const prev = new Array<number>(g.nodes.length).fill(-1);
  dist[s] = 0;
  const heap = new Heap();
  heap.push(0, s);
  while (heap.size) {
    const top = heap.pop();
    if (top!.key > dist[top!.val]) continue;
    if (top!.val === e) break;
    for (const ed of g.adj[top!.val]) {
      const nd = top!.key + ed.w;
      if (nd < dist[ed.to]) {
        dist[ed.to] = nd;
        prev[ed.to] = top!.val;
        heap.push(nd, ed.to);
      }
    }
  }
  if (dist[e] === Infinity) return null;
  const path: Pt[] = [];
  for (let cur = e; cur !== -1; cur = prev[cur]) {
    const n = g.nodes[cur];
    path.push({ x: n.x, z: n.z });
  }
  path.reverse();
  // walk precise endpoints
  path[0] = { x: from.x, z: from.z };
  path[path.length - 1] = { x: to.x, z: to.z };
  return path;
}

export interface Finalized {
  path: Pt[];
  /** cumulative distance at each path vertex */
  dist: number[];
  total: number;
}

/** attach cumulative distances for pointAlong(); */
export function finalize(pts: Pt[]): Finalized | null {
  if (!pts || pts.length < 2) return null;
  const dist = [0];
  for (let i = 1; i < pts.length; i++) {
    dist.push(dist[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  }
  return { path: pts, dist, total: dist[dist.length - 1] };
}

export function routeAlongRoads(from: Pt, to: Pt): Pt[] | null {
  if (!cache) cache = new Map();
  const key = `${from.x.toFixed(2)},${from.z.toFixed(2)}->${to.x.toFixed(2)},${to.z.toFixed(2)}`;
  if (cache.has(key)) return cache.get(key)!;
  const g = buildGraph();
  // cache hygiene: clear hard when oversized (clear-all is fine for a scene)
  if (cache.size > 400) cache.clear();
  const res = route(g, from, to);
  cache.set(key, res);
  return res;
}

/** position+heading at arc distance d along a finalized path (clamped). */
export function pointAlong(f: Finalized, d: number): { x: number; z: number; heading: number } {
  const t = Math.min(f.total, Math.max(0, d));
  // binary search segment
  let lo = 0, hi = f.dist.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (f.dist[mid] <= t) lo = mid;
    else hi = mid;
  }
  const a = f.path[lo];
  const b = f.path[Math.min(lo + 1, f.path.length - 1)];
  const seg = f.dist[Math.min(lo + 1, f.dist.length - 1)] - f.dist[lo];
  const p = seg > 0 ? (t - f.dist[lo]) / seg : 0;
  return {
    x: a.x + (b.x - a.x) * p,
    z: a.z + (b.z - a.z) * p,
    heading: Math.atan2(b.x - a.x, b.z - a.z),
  };
}

// Match each endpoint to an actual street segment. Follow adjacent segments
// only. A sketch may not cover the last mile and is never dispatch guidance.
type Snap={a:number;b:number;point:Pt;distance:number}
function snaps(g:Graph,p:Pt){
 const result:Snap[]=[]
 for(let a=0;a<g.nodes.length;a++){
  const u=g.nodes[a]
  if(Math.abs(u.x-p.x)>3||Math.abs(u.z-p.z)>3)continue
  for(const {to:b,w} of g.adj[a]){
   if(a>=b)continue
   const v=g.nodes[b],dx=v.x-u.x,dz=v.z-u.z
   const t=Math.max(0,Math.min(1,((p.x-u.x)*dx+(p.z-u.z)*dz)/(w*w)))
   const point={x:u.x+t*dx,z:u.z+t*dz}
   const distance=Math.hypot(p.x-point.x,p.z-point.z)
   if(distance<1.25)result.push({a,b,point,distance})
  }
 }
 return result.sort((a,b)=>a.distance-b.distance)
}
export function nearbyStreet(point:Pt){
 const g=buildGraph(),s=snaps(g,point)[0]
 if(!s||s.distance>.15)return null
 const a=g.nodes[s.a],b=g.nodes[s.b]
 return {...s.point,heading:Math.atan2(b.x-a.x,b.z-a.z)}
}
export function streetPreview(from:Pt,to:Pt){
 const g=buildGraph()
 const starts=snaps(g,from),ends=snaps(g,to)
 if(!starts.length||!ends.length)return null
 const visited=new Set<number>()
 // Find the closest pair on one connected component without inventing links.
 let best=Infinity,pair:[Snap,Snap]|null=null
 for(const start of starts){
 if(start.distance>=best)break
 if(visited.has(start.a))continue
 const component=new Set<number>(),queue=[start.a]
 while(queue.length){
 const n=queue.pop()!
 if(visited.has(n))continue
 visited.add(n);component.add(n)
 for(const e of g.adj[n])queue.push(e.to)
 }
 const end=ends.find(e=>component.has(e.a))
 if(end&&start.distance+end.distance<best&&Math.hypot(start.point.x-end.point.x,start.point.z-end.point.z)>.001){
 best=start.distance+end.distance;pair=[start,end]
 }
 }
 if(!pair)return null
 const [s,e]=pair
 if(s.a===e.a&&s.b===e.b)return [s.point,e.point]
 const middle=route(g,g.nodes[s.a],g.nodes[e.a])
 if(!middle)return null
 if(middle.length>1&&middle[1].x===g.nodes[s.b].x&&middle[1].z===g.nodes[s.b].z)middle.shift()
 if(middle.length>1&&middle.at(-2)!.x===g.nodes[e.b].x&&middle.at(-2)!.z===g.nodes[e.b].z)middle.pop()
 return [s.point,...middle,e.point]
}
