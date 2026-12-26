/**
 * Where things stand on the mapped streets: lanes, kerbs, and the nearest street to a place.
 * The streets are the OpenStreetMap data that the simulation routes on. Everything here only decides how
 * a position that the data gives is drawn. Results are metres unless a name says km.
 */
import { streets } from '../../data/streets';
import { finalize, pointAlong, type Finalized, type Pt } from '../ops/opsRouter';
import { streetWidth } from './world';

const CELL = 80;
interface Segment {
  way: number;
  /** Index of its first point in the street. */
  at: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
}
let grid: Map<string, Segment[]> | null = null;
const lines = new Map<number, Finalized>();

function segments() {
  if (grid) return grid;
  grid = new Map();
  streets.forEach((street, way) => {
    for (let at = 0; at + 1 < street.pts.length; at++) {
      const [ax, az] = street.pts[at].map((v) => v * 1000);
      const [bx, bz] = street.pts[at + 1].map((v) => v * 1000);
      const segment = { way, at, ax, az, bx, bz };
      for (let i = Math.floor(Math.min(ax, bx) / CELL); i <= Math.floor(Math.max(ax, bx) / CELL); i++)
        for (let j = Math.floor(Math.min(az, bz) / CELL); j <= Math.floor(Math.max(az, bz) / CELL); j++) {
          const key = i + ':' + j;
          const list = grid!.get(key);
          if (list) list.push(segment);
          else grid!.set(key, [segment]);
        }
    }
  });
  return grid;
}

/** The street as a line that can be walked, in kilometres. */
function lineOf(way: number) {
  let line = lines.get(way);
  if (!line) lines.set(way, (line = finalize(streets[way].pts.map(([x, z]) => ({ x, z })))!));
  return line;
}

export interface OnStreet {
  way: number;
  x: number;
  z: number;
  /** Direction in which the street was mapped. For a one-way street that is the direction of travel. */
  heading: number;
  width: number;
  oneway: boolean;
  /** Metres from the place that was asked for. */
  gap: number;
  /** Metres along the street. */
  along: number;
}

const turn = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** The nearest point on a street, or null when none is within `limit` metres. With `heading` only streets that run that way or against it count. */
export function nearestStreet(x: number, z: number, limit: number, heading?: number): OnStreet | null {
  const cells = segments();
  let best: { s: Segment; t: number; gap: number } | null = null;
  const reach = Math.ceil(limit / CELL);
  const ci = Math.floor(x / CELL);
  const cj = Math.floor(z / CELL);
  for (let i = ci - reach; i <= ci + reach; i++)
    for (let j = cj - reach; j <= cj + reach; j++)
      for (const s of cells.get(i + ':' + j) ?? []) {
        const dx = s.bx - s.ax;
        const dz = s.bz - s.az;
        const l2 = dx * dx + dz * dz;
        if (!l2) continue;
        if (heading !== undefined) {
          const off = turn(Math.atan2(dx, dz), heading);
          if (Math.min(off, Math.PI - off) > 0.35) continue;
        }
        const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l2));
        const gap = Math.hypot(s.ax + dx * t - x, s.az + dz * t - z);
        if (gap <= limit && (!best || gap < best.gap)) best = { s, t, gap };
      }
  if (!best) return null;
  const { s, t, gap } = best;
  const street = streets[s.way];
  return {
    way: s.way,
    x: s.ax + (s.bx - s.ax) * t,
    z: s.az + (s.bz - s.az) * t,
    heading: Math.atan2(s.bx - s.ax, s.bz - s.az),
    width: streetWidth(street),
    oneway: !!street.oneway,
    gap,
    along: lineOf(s.way).dist[s.at] * 1000 + Math.hypot(s.bx - s.ax, s.bz - s.az) * t,
  };
}

/** The point `along` metres down a street. */
export function walk(way: number, along: number) {
  const p = pointAlong(lineOf(way), along / 1000);
  return { x: p.x * 1000, z: p.z * 1000, heading: p.heading };
}
export const streetLength = (way: number) => lineOf(way).total * 1000;

/** Metres from the middle of a street to the middle of the lane that a vehicle uses. Pakistan drives on the left. */
export const laneOf = (width: number, oneway: boolean) => (oneway ? Math.min(2.4, width / 4) : width >= 16 ? 3.2 : width / 4);

const lanes = new WeakMap<Finalized, number[]>();
/** The lane offset for each part of a route. A route is drawn on the streets it was computed on. */
export function lanesOf(track: Finalized): number[] {
  let list = lanes.get(track);
  if (!list) {
    list = track.path.slice(1).map((b, i) => {
      const a = track.path[i];
      const on = nearestStreet((a.x + b.x) * 500, (a.z + b.z) * 500, 6, Math.atan2(b.x - a.x, b.z - a.z));
      return on ? laneOf(on.width, on.oneway) : 1.25;
    });
    lanes.set(track, list);
  }
  return list;
}

export interface Kerb {
  x: number;
  z: number;
  heading: number;
}
const kerbs = new Map<string, Kerb | null>();
/** Metres. The stations of the simulation stand up to 201 m from a mapped street. */
const KERB_REACH = 250;
/** Length of kerb for one parked vehicle, in metres. A fire truck is 8.3 m long. */
const BAY = 10;

/**
 * The parking place of a vehicle: at the left kerb of the street nearest to its station, one bay per vehicle.
 * Null when no street is near. `station` is in kilometres.
 */
export function kerbPlace(station: Pt, slot: number): Kerb | null {
  const key = `${station.x.toFixed(3)},${station.z.toFixed(3)},${slot}`;
  const known = kerbs.get(key);
  if (known !== undefined) return known;
  const on = nearestStreet(station.x * 1000, station.z * 1000, KERB_REACH);
  let place: Kerb | null = null;
  if (on) {
    const length = streetLength(on.way);
    // Bays before and behind the station, away from the ends of the street, where the junctions are.
    const bays: number[] = [];
    for (let k = 0; k < 60 && bays.length <= slot; k++) {
      const at = on.along + (k % 2 ? 1 : -1) * (Math.floor(k / 2) * BAY + BAY / 2);
      if (at > 6 && at < length - 6) bays.push(at);
    }
    const p = walk(on.way, bays[slot] ?? on.along);
    const side = on.width / 2 + (on.width > 6 ? 1.2 : 0.7);
    place = { x: p.x + Math.cos(p.heading) * side, z: p.z - Math.sin(p.heading) * side, heading: p.heading };
  }
  kerbs.set(key, place);
  return place;
}
