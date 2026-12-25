import { describe, expect, it } from 'vitest';
import { streets } from '../../data/streets';
import { clearedLots, clearedTrees, planWorld, worldPlan, ROAD_WIDTH_M, type Lot } from './world';

const lot = (over: Partial<Lot>): Lot => ({ x: 0, z: 0, r: 0, w: 8, d: 8, h: 6, s: 1, ...over });

describe('the static world', () => {
  // The plan takes a second or two: build it once for all tests.
  const plan = planWorld([{ x: -0.4, z: -0.1 }]);
  const lots = [...plan.tiles.values()].flat();

  it('plans houses, trees and fields from the street data', () => {
    expect(lots.length).toBeGreaterThan(500);
    expect([...plan.trees.values()].flat().length).toBeGreaterThan(500);
    expect(plan.real.length).toBeGreaterThan(100);
  }, 60000);

  it('is the same every time: no random numbers', () => {
    const again = planWorld([{ x: -0.4, z: -0.1 }]);
    expect([...again.tiles.values()].flat().length).toBe(lots.length);
    expect(again.fields.length).toBe(plan.fields.length);
  }, 60000);

  it('puts no illustrative house on a street', () => {
    let worst = Infinity;
    for (const l of lots.filter((_, i) => i % 40 === 0)) {
      for (const way of streets) {
        for (let i = 1; i < way.pts.length; i++) {
          const [ax, az] = way.pts[i - 1].map((v) => v * 1000);
          const [bx, bz] = way.pts[i].map((v) => v * 1000);
          if (Math.abs((ax + bx) / 2 - l.x) > 400 || Math.abs((az + bz) / 2 - l.z) > 400) continue;
          const len2 = (bx - ax) ** 2 + (bz - az) ** 2 || 1;
          const t = Math.max(0, Math.min(1, ((l.x - ax) * (bx - ax) + (l.z - az) * (bz - az)) / len2));
          const d = Math.hypot(l.x - (ax + t * (bx - ax)), l.z - (az + t * (bz - az)));
          worst = Math.min(worst, d - ROAD_WIDTH_M[way.cls] / 2);
        }
      }
    }
    expect(worst).toBeGreaterThan(0.5);
  }, 60000);
});

describe('open ground around incidents', () => {
  it('hides houses inside the box around a place, and only those', () => {
    const lots = [lot({ x: 10, z: 10 }), lot({ x: 100, z: 100 }), lot({ x: -26, z: -22 }), lot({ x: 0, z: 40 })];
    expect(clearedLots(lots, [{ x: 0, z: 0 }])).toEqual([true, false, true, false]);
  });

  it('hides nothing when there is no incident', () => {
    expect(clearedLots([lot({})], [])).toEqual([false]);
  });

  it('moves with the place, which is given in kilometres', () => {
    expect(clearedLots([lot({ x: 1010, z: 2010 })], [{ x: 1, z: 2 }])).toEqual([true]);
  });

  it('hides trees in the same box', () => {
    expect(
      clearedTrees(
        [
          [5, 5],
          [200, 0],
        ],
        [{ x: 0, z: 0 }],
      ),
    ).toEqual([true, false]);
  });
});

describe('worldPlan', () => {
  it('builds once for the same stations', () => {
    const a = worldPlan([{ x: 1, z: 1 }]);
    expect(worldPlan([{ x: 1, z: 1 }])).toBe(a);
  }, 60000);
});
