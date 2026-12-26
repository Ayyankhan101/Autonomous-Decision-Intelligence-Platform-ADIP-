// One-shot generator: raw Overpass json → dashboard/src/data/peshawarRoads.ts, or streets added to peshawarLocal.json
// Overpass queries + ODbL provenance: see tools/README.md.
// Run: node tools/gen_peshawar_roads.mjs <overpass.json> <out.ts | peshawarLocal.json>
import { readFileSync, writeFileSync } from 'node:fs';

const CEN_LON = 71.578, CEN_LAT = 34.008, K = 95, HALF = 16;
const [inp, out] = process.argv.slice(2);
const src = JSON.parse(readFileSync(inp, 'utf8'));

const ROAD_WIDTH = { motorway: 0.95, trunk: 0.95, primary: 0.7, secondary: 0.5, tertiary: 0.36 };
/** A slip road is one lane wide, so it gets the narrowest class. */
const classOf = (highway = '') => (highway.endsWith('_link') ? 'tertiary' : highway);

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

// Whole metres, as in peshawarLocal.json. Ways that share an OpenStreetMap node must share the exact point,
// or the road network falls apart. So every vertex stays, also the last one, and no short way is dropped.
const metre = (v) => Math.round(v * 1000) / 1000;
// Local streets: adds the ways that the file does not have yet. Rows are [id, x, z, x, z, …] in whole metres.
if (out.endsWith('.json')) {
  const rows = JSON.parse(readFileSync(out, 'utf8'));
  const known = new Set(rows.map(([id]) => id));
  for (const el of src.elements ?? []) {
    if (el.type !== 'way' || !el.geometry || known.has(el.id)) continue;
    const row = [el.id];
    for (const p of el.geometry) {
      const x = Math.round((p.lon - CEN_LON) * K * 1000), z = Math.round((CEN_LAT - p.lat) * K * 1000);
      if (Math.max(Math.abs(x), Math.abs(z)) > HALF * 1000) break;
      if (row.at(-2) !== x || row.at(-1) !== z || row.length === 1) row.push(x, z);
    }
    if (row.length > 4) rows.push(row);
  }
  writeFileSync(out, JSON.stringify(rows));
  console.log(`streets=${rows.length} added=${rows.length - known.size}`);
  process.exit(0);
}

const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const seen = new Set();
const ways = [];
for (const el of src.elements || []) {
  if (el.type !== 'way' || !el.geometry) continue;
  const cls = classOf(el.tags?.highway);
  if (!(cls in ROAD_WIDTH)) continue;
  // A way that leaves the square and comes back is two pieces.
  const pieces = [];
  let pts = [];
  for (let i = 0; i + 1 < el.geometry.length; i++) {
    const a = el.geometry[i], b = el.geometry[i + 1];
    if (!a || !b || a.lat == null || b.lat == null) continue;
    const c = clipSeg((a.lon - CEN_LON) * K, -(a.lat - CEN_LAT) * K, (b.lon - CEN_LON) * K, -(b.lat - CEN_LAT) * K);
    if (!c) continue;
    const p0 = [metre(c[0]), metre(c[1])], p1 = [metre(c[2]), metre(c[3])];
    if (!pts.length || !same(pts[pts.length - 1], p0)) pieces.push((pts = [p0]));
    if (!same(p0, p1)) pts.push(p1);
  }
  for (const piece of pieces) {
    const key = JSON.stringify(piece);
    if (piece.length < 2 || seen.has(key)) continue;
    seen.add(key);
    ways.push({ id: el.id, cls, ...(el.tags.oneway === 'yes' && { oneway: true }), pts: piece });
  }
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

/** oneway: one carriageway of a divided road, or a slip road. It sets the width that is drawn. Routes ignore it. */
export interface RoadWay { id: number; cls: RoadCls; oneway?: boolean; pts: [number, number][] }

export const PESHAWAR_ROADS: RoadWay[] = ${JSON.stringify(ways)};
`;
writeFileSync(out, `${hdr}\n\n${body}`);
const kb = Math.round((hdr.length + body.length) / 1024);
console.log(`ways=${ways.length} kb=${kb}`);
