import { describe, expect, it } from 'vitest';
import { ago, distance, duration } from './time';

describe('time wording', () => {
  it('measures from the simulation clock, not this computer', () => {
    // The simulation clock can stand still for hours, so "just now" would never become older.
    expect(ago('2026-09-27T10:00:00Z', '2026-09-27T10:00:59Z')).toBe('at 10:00:00 UTC');
    expect(ago('2026-09-27T10:00:00Z', '2026-09-27T10:05:10Z')).toBe('5 min ago');
    expect(ago('2026-09-27T10:00:00Z', '2026-09-27T12:30:00Z')).toBe('2 h ago');
  });

  it('shows the recorded time when there is no clock yet', () => {
    expect(ago('2026-09-27T10:00:00Z', null)).toBe('at 10:00:00 UTC');
  });

  it('does not round a short trip to zero or a long one to a decimal', () => {
    expect(duration(42)).toBe('42 s');
    expect(duration(120)).toBe('2 min');
    expect(duration(185)).toBe('3 min 5 s');
    expect(distance(850)).toBe('850 m');
    expect(distance(2340)).toBe('2.3 km');
  });
});
