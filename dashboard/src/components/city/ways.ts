/**
 * The ways of a trip in the 3D city: which lines are drawn, in which colour and order, and what the labels
 * say. The server finds the ways and makes up the traffic. This file only draws what it gets.
 */
import { distance, duration } from '../../lib/time';
import type { Way } from '../ops/journeys';
import type { Pt } from '../ops/opsRouter';
import type { RouteModel } from './model';

export const TAKEN_COLOR = '#3d78c4';
export const OTHER_COLOR = '#7f8b9b';
export const SLOW_COLOR = '#f08c00';
export const HEAVY_COLOR = '#d42a2a';
const PLAIN_COLOR = '#6d92bd';
const EDGE_COLOR = '#ffffff';

/** The parts of a way with the same traffic. Neighbours share a point, so the line has no gap. */
export function pieces(points: readonly Pt[], traffic: readonly number[]): { level: number; points: Pt[] }[] {
  const out: { level: number; points: Pt[] }[] = [];
  for (let i = 1; i < points.length; i++) {
    const level = traffic[i - 1] ?? 0;
    const last = out[out.length - 1];
    if (last?.level === level) last.points.push(points[i]);
    else out.push({ level, points: [points[i - 1], points[i]] });
  }
  return out;
}

/** The line without the points that are nearer than `least` (km) to the one before. A wide line with short parts has spikes in its bends. */
export function thin(points: readonly Pt[], least: number): Pt[] {
  const out = points.slice(0, 1);
  for (const p of points.slice(1, -1)) {
    const last = out[out.length - 1];
    if (Math.hypot(p.x - last.x, p.z - last.z) >= least) out.push(p);
  }
  const end = points[points.length - 1];
  const last = out[out.length - 1];
  // The end always stays. A point that is too close to it goes instead.
  if (out.length > 1 && Math.hypot(end.x - last.x, end.z - last.z) < least) out.pop();
  return points.length > 1 ? [...out, end] : out;
}

export interface Stroke {
  color: string;
  opacity: number;
  /** Metres, for the nearest view. */
  width: number;
  sketch: boolean;
  lines: Pt[][];
}

/** The lines of all routes, the lowest first. Each one is drawn over those before it. */
export function strokes(routes: readonly RouteModel[]): Stroke[] {
  const out: Stroke[] = [];
  const draw = (ways: readonly Pick<Way, 'points' | 'traffic'>[], color: string, edge: number, width: number, sketch = false) => {
    if (!ways.length) return;
    out.push({ color: EDGE_COLOR, opacity: 0.85, width: edge, sketch, lines: ways.map((way) => way.points) });
    const parts = ways.flatMap((way) => pieces(way.points, way.traffic));
    [color, SLOW_COLOR, HEAVY_COLOR].forEach((shade, level) => {
      const lines = parts.filter((part) => part.level === level).map((part) => part.points);
      if (lines.length) out.push({ color: shade, opacity: 1, width, sketch, lines });
    });
  };
  const some = (emphasised: boolean, sketch: boolean) => routes.filter((route) => route.emphasised === emphasised && route.sketch === sketch);
  // A route that nobody asked about has no traffic colours: the map would be full of them.
  for (const sketch of [false, true]) draw(some(false, sketch).map(({ points }) => ({ points, traffic: [] })), PLAIN_COLOR, 4, 2.6, sketch);
  draw(routes.flatMap((route) => route.others), OTHER_COLOR, 4.2, 2.8);
  for (const sketch of [false, true]) draw(some(true, sketch), TAKEN_COLOR, 5.4, 3.8, sketch);
  return out;
}

const length = (points: readonly Pt[]) => points.slice(1).reduce((sum, b, i) => sum + Math.hypot(b.x - points[i].x, b.z - points[i].z), 0);

const gap = (p: Pt, a: Pt, b: Pt) => {
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz);
};

/** Kilometres. Nearer than this a way runs along another one, and nobody could tell whose label it is. */
const BESIDE = 0.03;
const MOST_SPOTS = 12;
const SAMPLES = 40;

/**
 * Places for the label of a way: the farthest from the other ways first, and not close to each other. The way that is
 * taken is drawn over the others, so its label may also stand where they share a road.
 */
function spotsOf(points: readonly Pt[], others: readonly (readonly Pt[])[], taken: boolean): Pt[] {
  const total = length(points) || 1;
  const all: { p: Pt; along: number; away: number }[] = [];
  let from = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const step = Math.hypot(b.x - a.x, b.z - a.z);
    // Evenly along the way: this runs for every new state of the server, and a way can have hundreds of points.
    for (let along = ((all.length + 0.5) * total) / SAMPLES; along < from + step; along = ((all.length + 0.5) * total) / SAMPLES) {
      const t = (along - from) / step;
      const p = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
      all.push({ p, along, away: Math.min(...others.flatMap((other) => other.slice(1).map((end, j) => gap(p, other[j], end)))) });
    }
    from += step;
  }
  // Of equal places, the one nearest to the middle of the way.
  const score = (one: (typeof all)[number]) => one.away - 0.02 * Math.abs(one.along - total / 2);
  all.sort((a, b) => score(b) - score(a));
  const out = all.slice(0, 1);
  for (const one of all) {
    if (out.length === MOST_SPOTS) break;
    if ((taken || one.away > BESIDE) && out.every((other) => Math.hypot(other.p.x - one.p.x, other.p.z - one.p.z) > total / 20)) out.push(one);
  }
  return out.map((one) => one.p);
}

export interface WayLabel {
  key: string;
  taken: boolean;
  title: string;
  detail: string;
  /** Where it may stand, in kilometres: the best place first. */
  spots: Pt[];
}

/** A label for each way of a trip that has more than one: the way that is taken, and what the others cost. */
export function wayLabels(routes: readonly RouteModel[]): WayLabel[] {
  return routes
    .filter((route) => route.others.length)
    .flatMap((route) => {
      const best = route.seconds ?? 0;
      const ways: Way[] = [{ points: route.points, traffic: route.traffic, seconds: best }, ...route.others];
      return ways.map((way, i) => {
        const heavy = 1000 * pieces(way.points, way.traffic).reduce((sum, part) => sum + (part.level === 2 ? length(part.points) : 0), 0);
        const later = way.seconds - best;
        return {
          key: `${route.unit}-${i}`,
          taken: i === 0,
          title: i === 0 ? `Fastest, ${duration(best)}` : later > 0 ? `+${duration(later)}` : 'Same time',
          detail: heavy >= 1 ? `${distance(heavy)} in heavy traffic` : 'No heavy traffic',
          spots: spotsOf(way.points, ways.filter((other) => other !== way).map((other) => other.points), i === 0),
        };
      });
    });
}
