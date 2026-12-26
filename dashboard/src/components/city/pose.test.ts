import { describe, expect, it } from 'vitest';
import { BLEND_SECONDS, newBlend, stepBlend } from './pose';

describe('pose blending (port of useRoadPose)', () => {
  it('uses the server point as it is when there is no goal', () => {
    const state = newBlend();
    expect(stepBlend(state, null, 0.016)).toBeNull();
    expect(state.key).toBe('');
  });

  it('draws the first sample where the server says it is', () => {
    const state = newBlend();
    expect(stepBlend(state, { key: 'a', target: 0.4 }, 0.016)).toBe(0.4);
  });

  it('blends only between two consecutive samples', () => {
    const state = newBlend();
    stepBlend(state, { key: 'a', target: 100 }, 0.016);
    // a new sample arrives: start from where the unit is drawn now
    const first = stepBlend(state, { key: 'a', target: 200 }, BLEND_SECONDS / 2)!;
    expect(first).toBeCloseTo(150, 5);
    expect(stepBlend(state, { key: 'a', target: 200 }, BLEND_SECONDS / 2)).toBeCloseTo(200, 5);
  });

  it('never draws a unit beyond the latest sample', () => {
    const state = newBlend();
    stepBlend(state, { key: 'a', target: 100 }, 0.016);
    for (const dt of [0.001, 0.05, 0.5, 5, 60]) {
      const d = stepBlend(state, { key: 'a', target: 200 }, dt)!;
      expect(d).toBeLessThanOrEqual(200);
      expect(d).toBeGreaterThanOrEqual(100);
    }
  });

  it('does not extrapolate: with no new sample the unit stays on the last one', () => {
    const state = newBlend();
    stepBlend(state, { key: 'a', target: 100 }, 0.016);
    stepBlend(state, { key: 'a', target: 200 }, 0.016);
    for (let n = 0; n < 200; n++) stepBlend(state, { key: 'a', target: 200 }, 0.1);
    expect(stepBlend(state, { key: 'a', target: 200 }, 0.1)).toBe(200);
  });

  it('starts the next blend from the drawn position, not from the old sample', () => {
    const state = newBlend();
    stepBlend(state, { key: 'a', target: 0 }, 0.016);
    const mid = stepBlend(state, { key: 'a', target: 140 }, BLEND_SECONDS / 2)!;
    expect(mid).toBeCloseTo(70, 5);
    // a third sample before the second is reached
    const next = stepBlend(state, { key: 'a', target: 300 }, BLEND_SECONDS / 2)!;
    expect(next).toBeCloseTo(70 + (300 - 70) / 2, 5);
  });

  it('is longer than the time between two polls, so a vehicle does not stop between samples', () => {
    expect(BLEND_SECONDS).toBeGreaterThan(1.5);
  });

  it('holds a vehicle where it is drawn while the simulation is paused', () => {
    const state = newBlend();
    stepBlend(state, { key: 'a', target: 100 }, 0.016);
    const drawn = stepBlend(state, { key: 'a', target: 200 }, 0.5)!;
    expect(stepBlend(state, { key: 'a', target: 200 }, 0)).toBe(drawn);
    expect(stepBlend(state, { key: 'a', target: 200 }, 0.5)).toBeGreaterThan(drawn);
  });

  it('jumps when the key changes (new decision, session or phase)', () => {
    const state = newBlend();
    stepBlend(state, { key: 'a', target: 100 }, 0.016);
    expect(stepBlend(state, { key: 'b', target: 500 }, 0.016)).toBe(500);
  });

  it('jumps when the progress goes backwards', () => {
    const state = newBlend();
    stepBlend(state, { key: 'a', target: 100 }, 0.016);
    stepBlend(state, { key: 'a', target: 200 }, 10);
    expect(stepBlend(state, { key: 'a', target: 20 }, 0.016)).toBe(20);
  });

  it('does not resume a blend after the goal was dropped (simulation stopped)', () => {
    const state = newBlend();
    stepBlend(state, { key: 'a', target: 100 }, 0.016);
    stepBlend(state, { key: 'a', target: 200 }, 0.2);
    expect(stepBlend(state, null, 0.2)).toBeNull();
    expect(stepBlend(state, { key: 'a', target: 200 }, 0.016)).toBe(200);
  });
});
