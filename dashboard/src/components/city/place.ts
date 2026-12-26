/** Where a vehicle is drawn, relative to the position that the data gives it. All numbers are metres. */
import { pointAlong, type Finalized } from '../ops/opsRouter';
import { kerbPlace, lanesOf } from './roads';

export interface Placement {
  x: number;
  z: number;
  /** Radians, 0 faces +z (south). */
  heading: number;
  /** At the kerb of its station, not on the way. */
  parked: boolean;
}

/** The unit and its trip, as far as its place depends on them. */
export interface Trip {
  /** Kilometres. The latest server sample, or the station. */
  point: { x: number; z: number; heading: number | null };
  /** Its bay at the kerb of the station. */
  slot: number;
  track: Finalized | null;
  /** The trip leads back to the station. */
  back: boolean;
  /** Place in the row of vehicles that go to the same incident, and how many there are. */
  row: number;
  rows: number;
}

/** Metres between a stopped vehicle and the end of its route, so it does not hide the incident. */
const SHORT = 5;
/** Metres between two vehicles in a row. */
const GAP = 3;

/** How far along its track a vehicle is drawn, in metres. It never passes the sample, and vehicles do not stand in each other. */
export function drawnAt(trip: Pick<Trip, 'track' | 'back' | 'row' | 'rows'>, metres: number, length: number) {
  const total = trip.track!.total * 1000;
  const bay = length + GAP;
  const stop = length / 2 + SHORT;
  if (!trip.back) return Math.max(0, Math.min(metres, total - stop) - trip.row * bay);
  // On the way back the last in the row leaves first.
  return Math.min(total, Math.max(stop + trip.row * bay, metres - (trip.rows - 1 - trip.row) * bay));
}

/**
 * A vehicle on a trip stands in the left lane of the street, turned like the line between its axles. Before it
 * leaves, and when it has no route, it is parked at the kerb. `km` is the distance to draw along the track.
 */
export function placeUnit(trip: Trip, km: number, length: number): Placement {
  const at = trip.track ? drawnAt(trip, km * 1000, length) : 0;
  if (!trip.track || (!trip.back && at <= 0)) {
    const kerb = kerbPlace(trip.track ? trip.track.path[0] : trip.point, trip.slot);
    return kerb ? { ...kerb, parked: true } : { x: trip.point.x * 1000, z: trip.point.z * 1000, heading: trip.point.heading ?? 0, parked: true };
  }
  const { track } = trip;
  const p = pointAlong(track, at / 1000);
  const axle = (length * 0.32) / 1000;
  const front = pointAlong(track, at / 1000 + axle);
  const rear = pointAlong(track, at / 1000 - axle);
  const heading = front.x === rear.x && front.z === rear.z ? p.heading : Math.atan2(front.x - rear.x, front.z - rear.z);
  // The lane changes between two streets over the length of the vehicle, not at one point.
  const lane = (laneAt(track, at / 1000 + axle) + laneAt(track, at / 1000 - axle)) / 2;
  return { x: p.x * 1000 + Math.cos(heading) * lane, z: p.z * 1000 - Math.sin(heading) * lane, heading, parked: false };
}

function laneAt(track: Finalized, km: number) {
  const lanes = lanesOf(track);
  let i = 0;
  while (i < lanes.length - 1 && track.dist[i + 1] < km) i++;
  return lanes[i];
}
