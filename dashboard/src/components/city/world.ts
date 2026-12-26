/**
 * The part of the 3D city that never changes while the page is open: where the illustrative houses,
 * trees and fields stand. Roads and the old-city outlines are OpenStreetMap data (`data/streets`,
 * `ops/urbanPlan`). Everything planned here is illustrative and keeps off roads and mapped buildings.
 * No random numbers: the same input always gives the same city. 1 unit = 1 metre unless a name says km.
 */
import { streets } from '../../data/streets';
import type { RoadWay } from '../../data/peshawarRoads';
import type { Pt } from '../ops/opsRouter';
import { footprints, type Lot as Footprint } from '../ops/urbanPlan';
import { LANDMARKS } from './landmarks';

export const ROAD_WIDTH_M: Record<string, number> = { motorway: 24, trunk: 20, primary: 16, secondary: 12, tertiary: 9, local: 5 };
/** One carriageway of a divided road and a slip road are narrower than a road with both directions. */
export const streetWidth = (street: Pick<RoadWay, 'cls' | 'oneway'>) =>
  street.oneway && street.cls !== 'local' ? Math.max(6, ROAD_WIDTH_M[street.cls] * 0.55) : ROAD_WIDTH_M[street.cls];
export const rnd = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** An illustrative house. `s` is a seed that picks its colour and roof details. */
export interface Lot {
  x: number;
  z: number;
  r: number;
  w: number;
  d: number;
  h: number;
  s: number;
}
export interface FieldPatch {
  x: number;
  z: number;
  a: number;
  w: number;
  d: number;
  colour: number;
}
export interface WorldPlan {
  /** Mapped footprints (OpenStreetMap), without the ones under a landmark. */
  real: Footprint[];
  /** Illustrative houses by tile of 500 m. */
  tiles: Map<string, Lot[]>;
  /** Illustrative trees by tile of 600 m. */
  trees: Map<string, [number, number][]>;
  fields: FieldPatch[];
}

// A 2 m occupancy grid over the built-up area.
const X0 = -7000;
const Z0 = -4600;
const NX = 7000;
const NZ = 4500;
export const LOT_TILE = 500;
export const TREE_TILE = 600;
const push = <T>(map: Map<string, T[]>, key: string, value: T) => (map.has(key) ? map.get(key)!.push(value) : map.set(key, [value]));

export function planWorld(centres: Pt[]): WorldPlan {
  const grid = new Uint8Array(NX * NZ);
  const at = (x: number, z: number) => {
    const i = Math.floor((x - X0) / 2);
    const j = Math.floor((z - Z0) / 2);
    return i < 0 || j < 0 || i >= NX || j >= NZ ? -1 : j * NX + i;
  };
  /** 1 taken, 2 a house, 3 the carriageway of a street. */
  const mark = (x: number, z: number, v = 1) => {
    const k = at(x, z);
    if (k >= 0 && grid[k] !== 3) grid[k] = v;
  };

  for (const s of streets) {
    const h = (streetWidth(s) + (s.cls === 'local' ? 1.6 : 7)) / 2;
    const lane = streetWidth(s) / 2 + 0.8;
    for (let i = 1; i < s.pts.length; i++) {
      const [a, b] = s.pts[i - 1].map((v) => v * 1000);
      const [c, d] = s.pts[i].map((v) => v * 1000);
      const l = Math.hypot(c - a, d - b) || 1;
      const nx = -(d - b) / l;
      const nz = (c - a) / l;
      for (let t = 0; t <= l; t += 1.5) for (let o = -h; o <= h; o += 1.5) mark(a + ((c - a) * t) / l + nx * o, b + ((d - b) * t) / l + nz * o, Math.abs(o) <= lane ? 3 : 1);
      // A bend leaves a wedge on its outside that the two strips do not cover.
      for (let p = -h; p <= h; p += 1.5) for (let q = -h; q <= h; q += 1.5) if (Math.hypot(p, q) <= h) mark(c + p, d + q, Math.hypot(p, q) <= lane ? 3 : 1);
    }
  }
  for (const l of LANDMARKS)
    for (let x = -l.clear; x <= l.clear; x += 0.003)
      for (let z = -l.clear; z <= l.clear; z += 0.003) if (Math.hypot(x, z) <= l.clear) mark((l.pos.x + x) * 1000, (l.pos.z + z) * 1000);
  const real = footprints.filter((f) => {
    const [x, z] = f.path[0];
    return !LANDMARKS.some((l) => Math.hypot(l.pos.x - x, l.pos.z - z) < l.clear);
  });
  for (const f of real) {
    const xs = f.path.map((p) => p[0] * 1000);
    const zs = f.path.map((p) => p[1] * 1000);
    for (let x = Math.min(...xs); x <= Math.max(...xs); x += 1.8) for (let z = Math.min(...zs); z <= Math.max(...zs); z += 1.8) mark(x, z);
  }
  // Open ground beside every station, so the parked vehicles are not hidden behind houses.
  for (const q of centres) for (let x = -27; x <= 27; x += 1.8) for (let z = -23; z <= 36; z += 1.8) mark(q.x * 1000 + x, q.z * 1000 + z);

  // Illustrative infill along the mapped streets.
  const tiles = new Map<string, Lot[]>();
  const treesAt: [number, number][] = [];
  let seed = 1;
  const free = (x: number, z: number, ux: number, uz: number, w: number, d: number) => {
    for (let a = -w / 2; a <= w / 2 + 0.1; a += w / 5)
      for (let b = -d / 2; b <= d / 2 + 0.1; b += d / 5) {
        const k = at(x + ux * a - uz * b, z + uz * a + ux * b);
        if (k < 0 || grid[k]) return false;
      }
    return true;
  };
  const claim = (x: number, z: number, ux: number, uz: number, w: number, d: number) => {
    for (let p = -w / 2; p <= w / 2; p += 1.4) for (let q = -d / 2; q <= d / 2; q += 1.4) mark(x + ux * p - uz * q, z + uz * p + ux * q, 2);
  };
  for (const s of streets) {
    const localS = s.cls === 'local';
    const half = streetWidth(s) / 2;
    const edge = half + (localS ? 1.6 : 5);
    const rows = localS ? 2 : 4;
    for (let i = 1; i < s.pts.length; i++) {
      const [a, b] = s.pts[i - 1].map((v) => v * 1000);
      const [c, d] = s.pts[i].map((v) => v * 1000);
      const l = Math.hypot(c - a, d - b);
      if (l < 8) continue;
      const ux = (c - a) / l;
      const uz = (d - b) / l;
      for (const side of [-1, 1]) {
        let off = edge;
        for (let row = 0; row < rows; row++) {
          const dep = 9 + rnd(seed + row) * 5;
          for (let t = 3; t < l - 3; ) {
            seed++;
            const w = 7 + rnd(seed) * (localS ? 5 : 9);
            const x = a + ux * (t + w / 2) - uz * side * (off + dep / 2);
            const z = b + uz * (t + w / 2) + ux * side * (off + dep / 2);
            t += w + (rnd(seed + 0.4) < (localS ? 0.12 : 0.3 + row * 0.12) ? 7 + rnd(seed + 0.6) * 16 : 0.25);
            const far = Math.max(0, Math.hypot(x, z) - 2200) / 5200;
            if (rnd(seed + 0.2) < far * 0.55 + row * 0.07 || !free(x, z, ux, uz, w - 0.6, dep - 0.6)) continue;
            const floors = localS
              ? 2 + Math.floor(rnd(seed + 0.8) * 3)
              : row
                ? 1 + Math.floor(rnd(seed + 0.8) * 3)
                : 2 + Math.floor(rnd(seed + 0.8) * 4) + (rnd(seed + 0.9) > 0.94 ? 4 : 0);
            claim(x, z, ux, uz, w, dep);
            push(tiles, Math.floor(x / LOT_TILE) + ':' + Math.floor(z / LOT_TILE), {
              x,
              z,
              r: Math.atan2(-uz, ux),
              w: w - 0.5,
              d: dep - 0.4,
              h: floors * 3.2 + 0.7,
              s: seed,
            });
          }
          off += dep + (localS ? 0.6 : 2.5);
        }
        if (!localS)
          for (let t = 9; t < l; t += 15 + rnd(seed++) * 10)
            if (rnd(seed + 0.1) > 0.35) {
              const x = a + ux * t - uz * side * (half + 3.3);
              const z = b + uz * t + ux * side * (half + 3.3);
              // Not on the other carriageway of a divided road, nor on a street that joins here.
              if (grid[at(x, z)] !== 3) treesAt.push([x, z]);
            }
      }
    }
  }

  // Second pass: fill the blocks behind the street fronts, turned the same way as the nearest street.
  const segs = new Map<string, number[][]>();
  for (const st of streets)
    for (let i = 1; i < st.pts.length; i++) {
      const [p, q] = st.pts[i - 1].map((v) => v * 1000);
      const [r, t] = st.pts[i].map((v) => v * 1000);
      const l = Math.hypot(r - p, t - q);
      if (l > 1)
        for (let k = 0; k <= l; k += 14) {
          const x = p + ((r - p) * k) / l;
          const z = q + ((t - q) * k) / l;
          push(segs, Math.floor(x / 40) + ':' + Math.floor(z / 40), [x, z, (r - p) / l, (t - q) / l]);
        }
    }
  const near = (x: number, z: number, reach: number) => {
    let bd = reach;
    let best: number[] | null = null;
    const i = Math.floor(x / 40);
    const j = Math.floor(z / 40);
    const n = Math.ceil(reach / 40);
    for (let a = -n; a <= n; a++)
      for (let b = -n; b <= n; b++)
        for (const e of segs.get(i + a + ':' + (j + b)) ?? []) {
          const d = Math.hypot(e[0] - x, e[1] - z);
          if (d < bd) {
            bd = d;
            best = e;
          }
        }
    return best;
  };
  const park = (x: number, z: number) => Math.sin(x / 170 + 1.3) * Math.sin(z / 140 + 0.4) + 0.5 * Math.sin(x / 61 + z / 83);
  const fill = (x0: number, x1: number, z0: number, z1: number, reach: number, inside: (x: number, z: number) => boolean) => {
    for (let gx = x0; gx < x1; gx += 6)
      for (let gz = z0; gz < z1; gz += 6) {
        seed++;
        const x = gx + rnd(seed) * 4;
        const z = gz + rnd(seed + 0.3) * 4;
        const k = at(x, z);
        if (k < 0 || grid[k] || !inside(x, z)) continue;
        const e = near(x, z, reach);
        if (!e) continue;
        for (const size of [13, 10, 7.6, 5.4]) {
          const w = size * (0.9 + rnd(seed + 0.5) * 0.25);
          if (!free(x, z, e[2], e[3], w, size)) continue;
          claim(x, z, e[2], e[3], w, size);
          push(tiles, Math.floor(x / LOT_TILE) + ':' + Math.floor(z / LOT_TILE), {
            x,
            z,
            r: Math.atan2(-e[3], e[2]),
            w: w - 0.3,
            d: size - 0.3,
            h: (1 + Math.floor(rnd(seed + 0.8) * 3.4)) * 3.2 + 0.7,
            s: seed,
          });
          break;
        }
      }
  };
  fill(-3200, 2600, -2100, 1900, 46, (x, z) => park(x, z) < 1.12);
  // Neighbourhoods around the stations, thinner towards their edge.
  for (const c of centres) {
    const X = c.x * 1000;
    const Z = c.z * 1000;
    fill(X - 420, X + 420, Z - 420, Z + 420, 150, (x, z) => park(x, z) < 1.12 && Math.hypot(x - X, z - Z) < 250 + 170 * rnd(Math.floor(x / 37) + Math.floor(z / 37) * 9));
  }

  // Farmland beyond the last houses.
  const fields: FieldPatch[] = [];
  for (let i = 0; i < 9000; i++) {
    const x = X0 + rnd(i * 1.3 + 2) * NX * 2;
    const z = Z0 + rnd(i * 2.9 + 5) * NZ * 2;
    const a = Math.floor(rnd(Math.floor(x / 900) + Math.floor(z / 900) * 7) * 6) * 0.26;
    const u = Math.cos(a);
    const v = Math.sin(a);
    const w = 45 + rnd(i + 0.2) * 75;
    const d = 35 + rnd(i + 0.6) * 55;
    let ok = true;
    for (let p = -w / 2; ok && p <= w / 2; p += 5)
      for (let q = -d / 2; q <= d / 2; q += 5) {
        const k = at(x + u * p - v * q, z + v * p + u * q);
        if (k < 0 || grid[k]) {
          ok = false;
          break;
        }
      }
    if (!ok) continue;
    for (let p = -w / 2; p <= w / 2; p += 1.8) for (let q = -d / 2; q <= d / 2; q += 1.8) mark(x + u * p - v * q, z + v * p + u * q, 3);
    fields.push({ x, z, a, w, d, colour: Math.floor(rnd(i + 0.9) * 5) });
  }
  for (let i = 0; i < 9000; i++) {
    const x = X0 + rnd(i * 1.7) * NX * 2;
    const z = Z0 + rnd(i * 2.3 + 9) * NZ * 2;
    const k = at(x, z);
    if (k >= 0 && !grid[k]) treesAt.push([x, z]);
  }
  const trees = new Map<string, [number, number][]>();
  for (const t of treesAt) push(trees, Math.floor(t[0] / TREE_TILE) + ':' + Math.floor(t[1] / TREE_TILE), t);
  return { real, tiles, trees, fields };
}

let last: { key: string; plan: WorldPlan } | null = null;
/** The plan for these stations. It is built once, however often the view is opened. */
export function worldPlan(centres: Pt[]): WorldPlan {
  const key = centres
    .map((c) => c.x.toFixed(3) + ',' + c.z.toFixed(3))
    .sort()
    .join('|');
  if (last?.key !== key) last = { key, plan: planWorld(centres) };
  return last.plan;
}

// Open ground around an incident, in metres from its place.
const inBox = (x: number, z: number, c: Pt) => {
  const dx = x - c.x * 1000;
  const dz = z - c.z * 1000;
  return dx >= -27 && dx <= 27 && dz >= -23 && dz <= 36;
};
/** Which illustrative houses stand where an incident is, so the scene hides them. `clears` are in kilometres. */
export const clearedLots = (lots: readonly Lot[], clears: readonly Pt[]) => lots.map((l) => clears.some((c) => inBox(l.x, l.z, c)));
export const clearedTrees = (trees: readonly (readonly [number, number])[], clears: readonly Pt[]) =>
  trees.map((t) => clears.some((c) => inBox(t[0], t[1], c)));
