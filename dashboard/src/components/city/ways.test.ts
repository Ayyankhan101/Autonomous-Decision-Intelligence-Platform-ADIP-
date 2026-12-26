import { describe, expect, it } from 'vitest';
import type { RouteModel } from './model';
import { HEAVY_COLOR, SLOW_COLOR, pieces, strokes, thin, wayLabels } from './ways';

const at = (...xs: [number, number][]) => xs.map(([x, z]) => ({ x, z }));
const TAKEN = at([0, 0], [1, 0], [2, 0], [3, 0]);
const NORTH = at([0, 0], [0, 1], [3, 1], [3, 0]);
const route = (over: Partial<RouteModel> = {}): RouteModel => ({
  unit: 'amb-01',
  incident: 'inc-1',
  points: TAKEN,
  emphasised: true,
  sketch: false,
  traffic: [0, 0, 0],
  seconds: 50,
  others: [],
  ...over,
});

describe('pieces: the parts of a way with the same traffic', () => {
  it('cuts the way where the traffic changes, without a gap', () => {
    expect(pieces(TAKEN, [0, 2, 2])).toEqual([
      { level: 0, points: TAKEN.slice(0, 2) },
      { level: 2, points: TAKEN.slice(1) },
    ]);
  });

  it('is one free piece when the traffic is not known', () => {
    expect(pieces(TAKEN, [])).toEqual([{ level: 0, points: TAKEN }]);
  });
});

describe('thin: a line for a view from far away', () => {
  it('leaves out the points that are closer than asked, but never an end', () => {
    expect(thin(at([0, 0], [0.1, 0], [1, 0], [1.1, 0], [2, 0], [2.1, 0]), 0.5)).toEqual(at([0, 0], [1, 0], [2.1, 0]));
    expect(thin(at([0, 0], [0.1, 0]), 0.5)).toEqual(at([0, 0], [0.1, 0]));
  });
});

describe('strokes: the lines of the routes, from the lowest to the highest', () => {
  it('draws heavy traffic red and slow traffic orange', () => {
    const lines = strokes([route({ traffic: [0, 1, 2] })]);
    expect(lines.find((l) => l.color === SLOW_COLOR)?.lines).toEqual([TAKEN.slice(1, 3)]);
    expect(lines.find((l) => l.color === HEAVY_COLOR)?.lines).toEqual([TAKEN.slice(2)]);
  });

  it('puts the way that is taken above the others, and wider', () => {
    const lines = strokes([route({ others: [{ points: NORTH, traffic: [2, 0, 0], seconds: 90 }] })]);
    const taken = lines.findIndex((l) => l.lines.some((line) => line[1] === TAKEN[1]));
    const below = lines.slice(0, taken);
    expect(taken).toBeGreaterThan(0);
    expect(lines.slice(taken).some((l) => l.lines.some((line) => line[1] === NORTH[1]))).toBe(false);
    expect(Math.max(...lines.slice(taken).map((l) => l.width))).toBeGreaterThan(Math.max(...below.map((l) => l.width)));
    expect(below.some((l) => l.color === HEAVY_COLOR)).toBe(true);
  });

  it('draws every white edge below the line that it belongs to', () => {
    for (const routes of [[route()], [route({ emphasised: false })], [route({ others: [{ points: NORTH, traffic: [0, 0, 0], seconds: 90 }] })]]) {
      const lines = strokes(routes);
      expect(lines[0].color).toBe('#ffffff');
      expect(lines[lines.length - 1].color).not.toBe('#ffffff');
    }
  });

  it('shows no traffic on a route that nobody asked about', () => {
    const lines = strokes([route({ emphasised: false, traffic: [2, 2, 2] })]);
    expect(lines.some((l) => l.color === HEAVY_COLOR)).toBe(false);
  });

  it('keeps a sketched route dashed', () => {
    expect(strokes([route({ sketch: true })]).every((l) => l.sketch)).toBe(true);
    expect(strokes([route()]).some((l) => l.sketch)).toBe(false);
  });

  it('draws nothing without routes', () => {
    expect(strokes([])).toEqual([]);
  });
});

describe('wayLabels: what to take, and what the others cost', () => {
  const others = [{ points: NORTH, traffic: [0, 2, 0], seconds: 90 }];

  it('names the fastest way and the extra time of the others', () => {
    const [best, other] = wayLabels([route({ others })]);
    expect(best).toMatchObject({ taken: true, title: 'Fastest, 50 s', detail: 'No heavy traffic' });
    expect(other).toMatchObject({ taken: false, title: '+40 s', detail: '3.0 km in heavy traffic' });
  });

  it('puts a label on the part of the way that is far from the other ways', () => {
    const [best, other] = wayLabels([route({ others })]);
    expect(best.spots[0].z).toBe(0);
    expect(best.spots[0].x).toBeGreaterThan(0.5);
    expect(best.spots[0].x).toBeLessThan(2.5);
    expect(other.spots[0].z).toBe(1);
  });

  it('knows more places along the way, for when the first one is covered', () => {
    for (const { spots } of wayLabels([route({ others })])) {
      expect(spots.length).toBeGreaterThan(3);
      for (const [i, a] of spots.entries()) for (const b of spots.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.1);
    }
  });

  it('can put the label of the taken way on a shared part, after the places of its own', () => {
    // The first half is shared. The taken way is drawn on top, so its label is clear there too.
    const shared = [{ points: at([0, 0], [1.5, 0], [1.5, 1], [3, 1], [3, 0]), traffic: [0, 0, 0, 0], seconds: 90 }];
    const [best] = wayLabels([route({ others: shared })]);
    const own = best.spots.map((p) => p.x > 1.5);
    expect(own[0]).toBe(true);
    expect(own).toContain(false);
    expect(own.lastIndexOf(true)).toBeLessThan(own.indexOf(false));
  });

  it('never puts the label of another way where it runs along the one that is taken', () => {
    const shared = [{ points: at([0, 0], [1, 0], [1, 1], [3, 1], [3, 0]), traffic: [0, 0, 0, 0], seconds: 90 }];
    const [, other] = wayLabels([route({ others: shared })]);
    expect(other.spots.every((p) => p.z > 0)).toBe(true);
  });

  it('says so when another way takes the same time', () => {
    expect(wayLabels([route({ others: [{ ...others[0], seconds: 50 }] })])[1].title).toBe('Same time');
  });

  it('has nothing to say when there is no choice', () => {
    expect(wayLabels([route()])).toEqual([]);
  });
});
