import { describe, expect, it } from 'vitest';
import { streets } from '../../data/streets';
import { finalize, type Finalized } from '../ops/opsRouter';
import { drawnAt, placeUnit, type Trip } from './place';
import { kerbPlace, laneOf, lanesOf, nearestStreet } from './roads';
import { streetWidth } from './world';

const TRUCK = 8.3;
/** A long main road, so there is room to drive. */
const road = streets.find((s) => s.cls === 'primary' && !s.oneway && finalize(s.pts.map(([x, z]) => ({ x, z })))!.total > 0.4)!;
const track = finalize(road.pts.map(([x, z]) => ({ x, z })))!;
const trip = (over: Partial<Trip> = {}): Trip => ({ point: { x: 0, z: 0, heading: null }, slot: 0, track, back: false, row: 0, rows: 1, ...over });

describe('placeUnit: a vehicle on a trip', () => {
  it('is on the carriageway all the way, never beside the road', () => {
    for (let m = 1; m < track.total * 1000; m += 7) {
      const p = placeUnit(trip(), m / 1000, TRUCK);
      const on = nearestStreet(p.x, p.z, 30)!;
      expect(on.gap).toBeLessThan(on.width / 2);
    }
  });

  it('drives on the left of the road (Pakistan drives on the left), turned along it', () => {
    const line = finalize([
      { x: 50, z: 50 },
      { x: 50, z: 51 },
    ])!; // no mapped street here: a plain lane offset
    const p = placeUnit(trip({ track: line }), 0.5, TRUCK); // facing +z (south), left is +x (east)
    expect(p.heading).toBeCloseTo(0, 6);
    expect(p.x).toBeGreaterThan(50000);
    expect(p.z).toBeCloseTo(50500, 6);
  });

  it('turns through a corner and does not snap', () => {
    const corner = finalize([
      { x: 50, z: 50 },
      { x: 50, z: 50.1 },
      { x: 50.1, z: 50.1 },
    ])!;
    let last = placeUnit(trip({ track: corner }), 0.08, TRUCK).heading;
    for (let m = 80.5; m < 120; m += 0.5) {
      const { heading } = placeUnit(trip({ track: corner }), m / 1000, TRUCK);
      expect(Math.abs(heading - last)).toBeLessThan(0.3);
      last = heading;
    }
    expect(last).toBeCloseTo(Math.PI / 2, 3);
  });

  it('is parked at the kerb until it has left', () => {
    expect(placeUnit(trip(), 0, TRUCK).parked).toBe(true);
    expect(placeUnit(trip(), 0.05, TRUCK).parked).toBe(false);
  });
});

describe('drawnAt: metres along the track', () => {
  const long: Finalized = finalize([
    { x: 0, z: 0 },
    { x: 1, z: 0 },
  ])!;
  const at = (metres: number, over = {}) => drawnAt({ track: long, back: false, row: 0, rows: 1, ...over }, metres, 8);
  it('never passes the latest sample', () => {
    for (const m of [0, 10, 400, 990, 1000]) expect(at(m)).toBeLessThanOrEqual(m);
  });
  it('stops just before the incident', () => {
    expect(at(1000)).toBeLessThan(1000);
    expect(at(1000)).toBeGreaterThan(980);
  });
  it('keeps vehicles of one incident apart, there and back', () => {
    expect(at(1000, { rows: 2 }) - at(1000, { row: 1, rows: 2 })).toBeGreaterThan(8);
    expect(Math.abs(at(300, { back: true, rows: 2 }) - at(300, { back: true, row: 1, rows: 2 }))).toBeGreaterThan(8);
  });
  it('starts the way back where the way there ended, and ends it at the station', () => {
    expect(at(0, { back: true })).toBeCloseTo(1000 - at(1000), 6);
    expect(at(1000, { back: true })).toBe(1000);
  });
});

describe('parked vehicles', () => {
  const station = { x: track.path[0].x, z: track.path[0].z };
  it('stand at the kerb of a street, one bay each', () => {
    const places = [0, 1, 2].map((slot) => kerbPlace(station, slot)!);
    for (const p of places) {
      const on = nearestStreet(p.x, p.z, 40)!;
      expect(on.gap).toBeLessThan(on.width / 2 + 2);
    }
    for (const [i, a] of places.entries()) for (const b of places.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(8);
  });
  it('stay where the data puts them when no street is near', () => {
    const p = placeUnit(trip({ track: null, point: { x: 90, z: 90, heading: null } }), 0, TRUCK);
    expect([p.x, p.z, p.parked]).toEqual([90000, 90000, true]);
  });
});

describe('lanes', () => {
  it('fit inside the road that is drawn', () => {
    for (const s of streets) expect(laneOf(streetWidth(s), !!s.oneway) + 1).toBeLessThan(streetWidth(s) / 2);
  });
  it('are found for every part of a route on the streets', () => {
    expect(lanesOf(track)).toHaveLength(track.path.length - 1);
    expect(new Set(lanesOf(track))).toEqual(new Set([laneOf(streetWidth(road), false)]));
  });
});
