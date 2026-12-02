// One-shot generator: raw Overpass json → dashboard/src/data/peshawarRoads.ts
// Recipe from master-plan §D.4. Run: bun tools/gen_peshawar_roads.mjs <overpass.json> <out.ts>
import { readFileSync, writeFileSync } from 'node:fs';

const CEN_LON = 71.578, CEN_LAT = 34.008, K = 95, HALF = 16, MIN_D = 16;
const [inp, out] = process.argv.slice(2);
const src = JSON.parse(readFileSync(inp, 'utf8'));

const ROAD_WIDTH = { motorway: 0.95, trunk: 0.95, primary: 0.7, secondary: 0.5, tertiary: 0.36 };
const CLS = new Set(Object.keys(ROAD_WIDTH));

// Liang-Barsky clip of a segment to [-HALF,HALF]^2; returns [p0, p1] flattened or null
function clipSeg(ax, az, bx, bz) {
  let dx = bx - ax, dz = bz - az;
  let t0 = 0, t1 = 1;
  const p = [-dx, dx, -dz, dz];
  const q = [ax + HALF, HALF - ax, az + HALF, HALF - az];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return null; continue; }
    const r = q[i] / p[i];
    if (p[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
    else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return [ax + dx * t0, az + dz * t0, ax + dx * t1, az + dz * t1];
}

const r2 = (v) => Math.round(v * 100) / 100;
const seen = new Set();
const ways = [];
for (const el of src.elements || []) {
  if (el.type !== 'way' || !el.geometry) continue;
  const tags = el.tags || {};
  const cls = tags.highway;
  if (!CLS.has(cls)) continue;
  // build clipped polyline
  let pts = [];
  for (let i = 0; i + 1 < el.geometry.length; i++) {
    const a = el.geometry[i], b = el.geometry[i + 1];
    if (!a || !b || a.lat == null || b.lat == null) continue;
    const ax = (a.lon - CEN_LON) * K, az = -(a.lat - CEN_LAT) * K;
    const bx = (b.lon - CEN_LON) * K, bz = -(b.lat - CEN_LAT) * K;
    const c = clipSeg(ax, az, bx, bz);
    if (!c) continue;
    const p0 = [r2(c[0]), r2(c[1])], p1 = [r2(c[2]), r2(c[3])];
    if (!pts.length || Math.hypot(pts[pts.length - 1][0] - p0[0], pts[pts.length - 1][1] - p0[1]) >= 0.07) pts.push(p0);
    if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) >= 0.07) pts.push(p1);
  }
  // drop ways that became a tiny segment (or finished as exactly 2 pts < 0.35u)
  if (pts.length === 2 && Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) < 0.35) continue;
  if (pts.length < 2) continue;
  const key = JSON.stringify(pts);
  if (seen.has(key)) continue;
  seen.add(key);
  ways.push({ id: el.id, cls, pts });
}

const hdr = `/**
 * Peshawar street ribbons for the City Ops scene — UI-only geo art (D.4).
 * Projected from OpenStreetMap: x = (lon−71.578)·95, z = −(lat−34.008)·95,
 * Liang-Barsky clipped to |x|,|z| ≤ 16. Municipality data never imports this.
 *
 * OpenStreetMap © OpenStreetMap contributors (ODbL) — https://www.openstreetmap.org/copyright
 */`;
const body = `export type RoadCls = keyof typeof ROAD_WIDTH;

export const ROAD_WIDTH: { [k: string]: number } = ${JSON.stringify(ROAD_WIDTH)};

export interface RoadWay { id: number; cls: RoadCls; pts: [number, number][] }

export const PESHAWAR_ROADS: RoadWay[] = ${JSON.stringify(ways)};

export const ROAD_EXPORT_META = {
  source: 'Overpass API way["highway"~"^(motorway|trunk|primary|secondary|tertiary)$"] (33.95,71.45,34.06,71.62)',
  generated: ${JSON.stringify(new Date().toISOString())},
  derived_from_notebook_seed: 42,
};
`;
writeFileSync(out, `${hdr}\n\n${body}`);
const kb = Math.round((hdr.length + body.length) / 1024);
console.log(`ways=${ways.length} kb=${kb}`);
