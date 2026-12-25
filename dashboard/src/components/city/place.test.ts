import { describe, expect, it } from 'vitest';
import { placeUnit } from './place';

describe('placeUnit: where a vehicle is drawn, in metres', () => {
  it('drives on the left of the road line (Pakistan drives on the left)', () => {
    // facing +z (south), left is +x (east)
    const p = placeUnit({ x: 1, z: 2, heading: 0 }, { parked: false, slot: 0, atScene: false });
    expect(p.x).toBeCloseTo(1000 + 2.4, 6);
    expect(p.z).toBeCloseTo(2000, 6);
    expect(p.heading).toBe(0);
    // facing +x (east), left is -z (north)
    const q = placeUnit({ x: 1, z: 2, heading: Math.PI / 2 }, { parked: false, slot: 0, atScene: false });
    expect(q.x).toBeCloseTo(1000, 6);
    expect(q.z).toBeCloseTo(2000 - 2.4, 6);
  });

  it('stops 13 m short of the scene, behind the direction of travel', () => {
    const p = placeUnit({ x: 0, z: 0, heading: 0 }, { parked: false, slot: 0, atScene: true });
    expect(p.z).toBeCloseTo(-13, 6);
    const q = placeUnit({ x: 0, z: 0, heading: Math.PI / 2 }, { parked: false, slot: 0, atScene: true });
    expect(q.x).toBeCloseTo(-13, 6);
  });

  it('parks beside the station, one place per vehicle', () => {
    const a = placeUnit({ x: 0, z: 0, heading: null }, { parked: true, slot: 0, atScene: false });
    const b = placeUnit({ x: 0, z: 0, heading: null }, { parked: true, slot: 2, atScene: false });
    expect(b.x - a.x).toBeCloseTo(2 * 4.2, 6);
    expect(a.z).toBe(b.z);
    expect(a.heading).toBe(0.2);
  });

  it('treats a missing heading as north-facing zero', () => {
    const p = placeUnit({ x: 0, z: 0, heading: null }, { parked: false, slot: 0, atScene: false });
    expect(p.heading).toBe(0);
  });
});
