/** Which labels of the 3D city are shown when they would cover each other: the more important one wins. */
import { groupNear } from '../ops/stations';

export interface Label {
  el: HTMLElement;
  /** A chip names a vehicle that was picked, a badge stands in for a small one, a way has a time, a name is a place. */
  kind: 'pin' | 'chip' | 'badge' | 'way' | 'station' | 'name';
  /** A lower one is more important. */
  rank: number;
  /** Pixels. The middle of the label, or the bottom of a chip. */
  x: number;
  y: number;
  /** Other places for the label, the best first. That of a way has the whole way to stand on. */
  spots?: readonly { x: number; y: number }[];
}
/** A pin that has no room becomes a dot: the incident stays on the map and can still be clicked. */
export type Look = 'full' | 'dot' | 'hidden';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Half sizes, a little smaller than drawn: labels may touch. */
const PIN = 15;
const DOT = 6;
const BADGE = 11;
const STATION = 12;

function boxOf({ kind, el }: Label, { x, y }: { x: number; y: number }): Box {
  if (kind === 'pin') return { x, y, w: PIN, h: PIN };
  if (kind === 'badge') return { x, y, w: BADGE, h: BADGE };
  if (kind === 'station') return { x, y, w: STATION, h: STATION };
  if (kind === 'chip') return { x, y: y - 24, w: 80, h: 22 };
  if (kind === 'way') return { x, y, w: 76, h: 28 };
  return { x, y, w: (el.textContent?.length ?? 0) * 3.4 + 8, h: 11 };
}
const meet = (a: Box, b: Box) => Math.abs(a.x - b.x) < a.w + b.w && Math.abs(a.y - b.y) < a.h + b.h;

/** The sign of a station stands on its place with a point: from there to the middle of the house, in pixels. */
export const STATION_LIFT = 20;
/** Where the name of a place can go when a sign stands there: a little lower, lower, or higher. */
export const nameSpots = ({ x, y }: { x: number; y: number }) => [8, 26, -36].map((dy) => ({ x, y: y + dy }));

export interface Placed {
  label: Label;
  look: Look;
  x: number;
  y: number;
  /** Stations that would cover each other are shown as the first of them, and this is all of them. */
  group?: Label[];
}

export function arrange(labels: readonly Label[]): Placed[] {
  const taken: Box[] = [];
  const near = (a: Label, b: Label) => meet(boxOf(a, a), boxOf(b, b));
  const groups = new Map(groupNear(labels.filter((label) => label.kind === 'station'), near).map((group) => [group[0], group]));
  const covered = labels.filter((label) => label.kind === 'station' && !groups.has(label));
  // The sign of a group can stand at each of its stations. The other labels have the places that they were given.
  const placesOf = (label: Label) => [label, ...(label.kind === 'station' ? (groups.get(label)?.slice(1) ?? []) : (label.spots ?? []))].map((spot) => ({ spot, box: boxOf(label, spot) }));
  const isFree = ({ box }: { box: Box }) => !taken.some((other) => meet(box, other));
  const order = labels.filter((label) => !covered.includes(label)).sort((a, b) => a.rank - b.rank);
  const placed = order.map((label, i): Placed => {
    const boxes = placesOf(label);
    let room = label.rank === 0 || label.kind === 'chip' ? boxes[0] : boxes.find(isFree);
    if (room && label.kind === 'way') {
      // Of its free places, the first one that leaves room for the most of the other ways.
      const later = order.slice(i + 1).filter((other) => other.kind === 'way').map((other) => placesOf(other).filter(isFree));
      const fitting = (box: Box) => later.filter((places) => places.some((other) => !meet(other.box, box))).length;
      for (const place of boxes.filter(isFree)) if (fitting(place.box) > fitting(room.box)) room = place;
    }
    const { spot, box } = room ?? boxes[0];
    const look: Look = room ? 'full' : label.kind === 'pin' ? 'dot' : 'hidden';
    if (look === 'full') taken.push(box);
    else if (look === 'dot') taken.push({ ...box, w: DOT, h: DOT });
    return { label, look, x: spot.x, y: spot.y, group: groups.get(label) };
  });
  return [...placed, ...covered.map((label): Placed => ({ label, look: 'hidden', x: label.x, y: label.y }))];
}

/** What a screen reader says for the sign of stations that stand together. */
export const groupText = (texts: readonly string[]) => (texts.length > 1 ? `${texts.length} stations: ${texts.join('; ')}` : (texts[0] ?? ''));

/** Pixels. The height of the details of a vehicle. */
export const CHIP_HEIGHT = 62;
/**
 * The details of a vehicle stand above it, or below it when the end of its trip is higher in the picture: there they
 * would cover the route. `was`: where they are now. They stay there while both are about as high.
 */
export function chipBelow(was: boolean, vehicle: { y: number }, end: { y: number } | null): boolean {
  if (!end) return false;
  return Math.abs(vehicle.y - end.y) > 24 ? end.y < vehicle.y : was;
}

/** A vehicle as it is in the picture now: its middle and its length in pixels. `seen` is null outside the picture. */
export interface Target {
  id: string;
  onTrip: boolean;
  seen: { x: number; y: number; px: number } | null;
}
/** The vehicle at a point of the picture. A speck counts only when it is on a trip: the camera can be locked on that one. */
export function vehicleAt(x: number, y: number, units: Iterable<Target>): string | null {
  let best: string | null = null;
  let least = Infinity;
  for (const { id, onTrip, seen } of units) {
    if (!seen || (seen.px < 8 && !onTrip)) continue;
    const d = Math.hypot(x - seen.x, y - seen.y);
    if (d < least && d < Math.max(14, seen.px * 0.6)) {
      least = d;
      best = id;
    }
  }
  return best;
}
