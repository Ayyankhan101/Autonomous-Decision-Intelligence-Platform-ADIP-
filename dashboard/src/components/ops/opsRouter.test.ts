import { describe, expect, it } from 'vitest';
import { PESHAWAR_ROADS } from '../../data/peshawarRoads';
import { buildGraph, finalize, pointAlong, routeAlongRoads } from './opsRouter';
import type { Graph, Pt } from './opsRouter';

/** Two well-separated endpoints on the LARGEST connected component of the
 * real OSM graph (the asset has small disconnected way-slivers; scene code
 * beelines those per D.4 — tests route within the main city network). */
function routeFixtures(): [Pt, Pt] {
  const g: Graph = buildGraph();
  const comp = new Array<number>(g.nodes.length).fill(-1);
  const sizes: number[] = [];
  for (let s = 0; s < g.nodes.length; s++) {
    if (comp[s] !== -1) continue;
    const stack = [s];
    const members: number[] = [];
    while (stack.length) {
      const n = stack.pop()!;
      if (comp[n] !== -1) continue;
      comp[n] = sizes.length;
      members.push(n);
      for (const e of g.adj[n]) if (comp[e.to] === -1) stack.push(e.to);
    }
    sizes.push(members.length);
  }
  const big = sizes.indexOf(Math.max(...sizes));
  const members = g.nodes
    .map((_, i) => i)
    .filter((i) => comp[i] === big)
    .map((i) => ({ x: g.nodes[i].x, z: g.nodes[i].z }));
  let a = members[0];
  let b = members[members.length >> 1];
  let best = -1;
  for (const m of members) {
    const d = Math.hypot(m.x - a.x, m.z - a.z);
    if (d > best) { best = d; b = m; }
  }
  return [a, b];
}

const [NW, SE] = routeFixtures();

describe('street graph (real OSM asset)', () => {
  it('roads asset exists with >500 ways', () => {
    expect(PESHAWAR_ROADS.length).toBeGreaterThan(500);
  });

  it('graph builds with > 500 nodes and > 500 edges', () => {
    const g = buildGraph();
    expect(g.nodes.length).toBeGreaterThan(500);
    const edgeCount = g.adj.reduce((n, l) => n + l.length, 0);
    expect(edgeCount).toBeGreaterThan(500);
  });

  it('all node positions are within the clipped viewport', () => {
    const g = buildGraph();
    for (const n of g.nodes) {
      expect(Math.abs(n.x)).toBeLessThanOrEqual(16.1);
      expect(Math.abs(n.z)).toBeLessThanOrEqual(16.1);
    }
  });
});

describe('routeAlongRoads', () => {
  it('returns a path with ≥ 2 points on a real pair', () => {
    const pts = routeAlongRoads(NW, SE);
    expect(pts).not.toBeNull();
    expect(pts!.length).toBeGreaterThanOrEqual(2);
  });

  it('is deterministic (cache niceness, not correctness drift)', () => {
    const a = routeAlongRoads(NW, SE);
    const b = routeAlongRoads(NW, SE);
    expect(a).toEqual(b);
  });

  it('same trivial route works', () => {
    const pt = { x: 1.23, z: 4.56 };
    const pts = routeAlongRoads(pt, pt);
    expect(pts).not.toBeNull();
    expect(pts!.length).toBeGreaterThanOrEqual(2);
  });
});

describe('finalize + pointAlong', () => {
  const f = finalize(routeAlongRoads(NW, SE) ?? [])!;

  it('cumulative distances are monotonically non-decreasing', () => {
    for (let i = 1; i < f.dist.length; i++) {
      expect(f.dist[i]).toBeGreaterThanOrEqual(f.dist[i - 1]);
    }
    expect(f.total).toBeGreaterThan(0);
  });

  it('route endpoints are exact', () => {
    expect(f.path[0].x).toBeCloseTo(NW.x, 6);
    expect(f.path[0].z).toBeCloseTo(NW.z, 6);
    expect(f.path[f.path.length - 1].x).toBeCloseTo(SE.x, 6);
    expect(f.path[f.path.length - 1].z).toBeCloseTo(SE.z, 6);
  });

  it('pointAlong at 0 / mid / end', () => {
    const s = pointAlong(f, 0);
    expect(s.x).toBeCloseTo(NW.x, 6);
    expect(s.z).toBeCloseTo(NW.z, 6);

    const e = pointAlong(f, f.total);
    expect(e.x).toBeCloseTo(SE.x, 6);
    expect(e.z).toBeCloseTo(SE.z, 6);

    const m = pointAlong(f, f.total / 2);
    // mid is between start and end
    expect(m.x).toBeGreaterThanOrEqual(Math.min(NW.x, SE.x));
    expect(m.x).toBeLessThanOrEqual(Math.max(NW.x, SE.x));
    expect(m.z).toBeGreaterThanOrEqual(Math.min(NW.z, SE.z));
    expect(m.z).toBeLessThanOrEqual(Math.max(NW.z, SE.z));
    // heading is finite
    expect(Number.isNaN(m.heading)).toBe(false);
  });

  it('pointAlong clamps out-of-range d', () => {
    const neg = pointAlong(f, -5);
    expect(neg.x).toBeCloseTo(NW.x, 6);
    const over = pointAlong(f, f.total + 100);
    expect(over.x).toBeCloseTo(SE.x, 6);
  });
});
