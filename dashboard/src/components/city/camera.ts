/**
 * Where the 3D camera goes, from the state of the ops store. The store keeps the zoom of the old
 * orthographic scene (larger = closer), because the Presenter, the map and the case panel write it.
 * The perspective camera needs a distance, so the zoom is turned into one here.
 */
import type { Zone } from '../../types/api';
import { zoneCentroidXZ } from '../ops/opsData';
import type { Pt } from '../ops/opsRouter';
import type { FocusPoint } from '../ops/opsStore';

/** Nearest and farthest distance of the camera from its target, in metres. The five zones are 14 km apart. */
export const MIN_DISTANCE = 45;
export const MAX_DISTANCE = 24000;
/** The middle of the street data, in kilometres: the view of the whole city. */
export const CITY_CENTRE: FocusPoint = { x: -1.4, z: 0 };
/** Direction from the target to the camera: a sunlit angle that every view starts from. */
export const VIEW_DIRECTION: readonly [number, number, number] = [0.55, 0.62, 0.78];
/** A steeper angle for following a vehicle, so the houses along the street do not hide it. */
export const FOLLOW_DIRECTION: readonly [number, number, number] = [0.42, 0.9, 0.6];
/** The lowest view, in radians from straight above: the camera stays over the ground. */
export const MAX_POLAR = 1.45;
/** How far from the middle of the city the camera may look, in metres. The street data ends at 16 km. */
export const REACH = 15000;

/**
 * Store zoom against distance in metres. The pairs at 56, 2200, 2550 and 3300 are views of the approved
 * mockup. From 400 to 1733 the distance is 572000 / zoom: the Presenter writes zoom = 520 / span (km) to
 * fit a station and an incident, and this keeps that span inside the picture with a margin.
 */
const ANCHORS: readonly (readonly [zoom: number, metres: number])[] = [
  [16, MAX_DISTANCE],
  [56, 5200], // whole city: resetView()
  [400, 1430], // a span of 1.3 km
  [1733, 330], // a span of 0.3 km
  [2200, 240], // an incident
  [2550, 190], // following in the Presenter
  [3300, 150], // following a unit
  [9500, MIN_DISTANCE],
];

/** Distance in metres for a store zoom. Straight in log-log space between the anchors. */
export function distanceForZoom(zoom: number): number {
  const first = ANCHORS[0];
  const last = ANCHORS[ANCHORS.length - 1];
  const z = Number.isFinite(zoom) ? Math.min(last[0], Math.max(first[0], zoom)) : last[0];
  for (let i = 1; i < ANCHORS.length; i++) {
    const [z1, d1] = ANCHORS[i];
    if (z > z1) continue;
    const [z0, d0] = ANCHORS[i - 1];
    const t = Math.log(z / z0) / Math.log(z1 / z0);
    const metres = Math.exp(Math.log(d0) + t * (Math.log(d1) - Math.log(d0)));
    return Math.min(MAX_DISTANCE, Math.max(MIN_DISTANCE, metres));
  }
  return last[1];
}

export interface CameraGoal {
  /** The point on the ground that the camera looks at, in metres. */
  x: number;
  z: number;
  distance: number;
}

/**
 * `fit` is the view of the whole city that fits every zone and open incident. It stands in for the plain
 * centre of the city when the store says "whole city" (no focus point, no zone).
 */
export function cameraGoal(state: { focusPoint: FocusPoint | null; zoneFocus: Zone | null; zoom: number }, fit?: CameraGoal | null): CameraGoal {
  if (fit && !state.focusPoint && !state.zoneFocus) return fit;
  const target = state.focusPoint ?? (state.zoneFocus ? zoneCentroidXZ(state.zoneFocus) : CITY_CENTRE);
  return { x: target.x * 1000, z: target.z * 1000, distance: distanceForZoom(state.zoom) };
}

/** The + and - buttons act on the distance that the camera has now, so a manual wheel zoom is respected. */
export const zoomedDistance = (distance: number, factor: number) =>
  Math.min(MAX_DISTANCE, Math.max(MIN_DISTANCE, distance * factor));

/** Seconds of a camera flight. A person who asked for reduced motion gets a jump instead. */
export const FLY_SECONDS = 1.3;
export const easeOut = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;

// ---------------------------------------------------------------- fitting points into the picture

const D = VIEW_DIRECTION.map((v) => v / Math.hypot(...VIEW_DIRECTION));
const FORWARD = D.map((v) => -v);
/** Screen right, up and the length of "up" on the ground, for a camera that looks along FORWARD with y up. Right and up have length 1. */
const FLAT = Math.hypot(FORWARD[0], FORWARD[2]);
const RIGHT = [-FORWARD[2] / FLAT, 0, FORWARD[0] / FLAT];
const UP = [-RIGHT[2] * FORWARD[1], RIGHT[2] * FORWARD[0] - RIGHT[0] * FORWARD[2], RIGHT[0] * FORWARD[1]];
const UP_GROUND = Math.hypot(UP[0], UP[2]);
export const TAN_V = Math.tan((21 * Math.PI) / 180); // the camera has a vertical field of view of 42 degrees

/** Where a point of the ground (kilometres) falls on the screen, -1..1, and its depth in metres. */
export function project(goal: CameraGoal, point: Pt, aspect: number) {
  const v = [point.x * 1000 - goal.x - goal.distance * D[0], -goal.distance * D[1], point.z * 1000 - goal.z - goal.distance * D[2]];
  const depth = v[0] * FORWARD[0] + v[1] * FORWARD[1] + v[2] * FORWARD[2];
  return {
    x: (v[0] * RIGHT[0] + v[2] * RIGHT[2]) / (depth * TAN_V * aspect),
    y: (v[0] * UP[0] + v[1] * UP[1] + v[2] * UP[2]) / (depth * TAN_V),
    depth,
  };
}

export interface FitOptions {
  /** Size of the canvas in pixels. */
  width: number;
  height: number;
  /** Pixels at the left and at the top that something covers (the View panel). */
  insetLeft: number;
  insetTop: number;
  /** Pixels at the bottom that something covers (the meaning of the colours, the lock). */
  insetBottom?: number;
  /** Pixels to keep free around the points, for the size of a pin. */
  margin: number;
}

/**
 * The nearest view that shows all points inside the part of the canvas that is not covered. The camera keeps
 * the direction of every other view; this finds its target and distance.
 */
export function fitView(points: readonly Pt[], o: FitOptions): CameraGoal {
  const pts = points.length ? points : [CITY_CENTRE];
  const aspect = o.width / o.height;
  const xmin = -1 + (2 * (o.insetLeft + o.margin)) / o.width;
  const xmax = 1 - (2 * o.margin) / o.width;
  const ymin = -1 + (2 * ((o.insetBottom ?? 0) + o.margin)) / o.height;
  const ymax = 1 - (2 * (o.insetTop + o.margin)) / o.height;
  const middle = { x: (xmin + xmax) / 2, y: (ymin + ymax) / 2 };
  const centred = (distance: number) => {
    const goal: CameraGoal = { x: (pts.reduce((sum, p) => sum + p.x, 0) / pts.length) * 1000, z: (pts.reduce((sum, p) => sum + p.z, 0) / pts.length) * 1000, distance };
    let fits = false;
    for (let step = 0; step < 40; step++) {
      const at = pts.map((p) => project(goal, p, aspect));
      if (at.some((p) => p.depth <= 0)) return { goal, fits: false };
      const x0 = Math.min(...at.map((p) => p.x));
      const x1 = Math.max(...at.map((p) => p.x));
      const y0 = Math.min(...at.map((p) => p.y));
      const y1 = Math.max(...at.map((p) => p.y));
      fits = x0 >= xmin && x1 <= xmax && y0 >= ymin && y1 <= ymax;
      if (fits) break;
      // Move the target so that the middle of the points falls in the middle of the free part.
      const depth = at.reduce((sum, p) => sum + p.depth, 0) / at.length;
      const right = ((x0 + x1) / 2 - middle.x) * depth * TAN_V * aspect;
      const up = (((y0 + y1) / 2 - middle.y) * depth * TAN_V) / UP_GROUND;
      goal.x += RIGHT[0] * right + (UP[0] / UP_GROUND) * up;
      goal.z += RIGHT[2] * right + (UP[2] / UP_GROUND) * up;
    }
    return { goal, fits };
  };
  let last: CameraGoal = { x: CITY_CENTRE.x * 1000, z: CITY_CENTRE.z * 1000, distance: MAX_DISTANCE };
  for (let distance = 240; distance < MAX_DISTANCE * 1.03; distance *= 1.03) {
    const d = Math.min(distance, MAX_DISTANCE);
    const { goal, fits } = centred(d);
    last = goal;
    if (fits) return goal;
  }
  return last;
}

/** At least this share of the half picture is used on each side, also when a panel covers more than that. */
const LEAST_SIDE = 0.2;

/**
 * The nearest distance at which a camera that looks at `centre` (metres) from `dir` (length 1) has all `points`
 * (kilometres) in the free part of the canvas. The centre stays in the middle: the camera is locked on a vehicle there.
 */
export function lockDistance(centre: { x: number; z: number }, points: readonly Pt[], dir: { x: number; y: number; z: number }, o: FitOptions): number {
  const aspect = o.width / o.height;
  const side = (covered: number, size: number) => Math.max(LEAST_SIDE, 1 - (2 * (covered + o.margin)) / size);
  const [left, right] = [side(o.insetLeft, o.width), side(0, o.width)];
  const [top, bottom] = [side(o.insetTop, o.height), side(o.insetBottom ?? 0, o.height)];
  // Screen right and up on the ground, for a camera that looks along -dir with y up.
  const flat = Math.hypot(dir.x, dir.z) || 1;
  const [rx, rz] = [dir.z / flat, -dir.x / flat];
  let distance = distanceForZoom(3300);
  for (const p of points) {
    const [x, z] = [p.x * 1000 - centre.x, p.z * 1000 - centre.z];
    const across = x * rx + z * rz;
    const nearer = x * dir.x + z * dir.z; // a point on the side of the camera needs more distance
    const up = (-nearer * dir.y) / flat;
    distance = Math.max(distance, Math.abs(across) / (TAN_V * aspect * (across < 0 ? left : right)) + nearer, Math.abs(up) / (TAN_V * (up < 0 ? bottom : top)) + nearer);
  }
  return Math.min(MAX_DISTANCE, distance);
}
