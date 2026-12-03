import { describe, expect, it } from 'vitest';
import type { DecisionState, Priority } from '../types/api';
import { DECISION_STATE_THEME, PRIORITY_COLOR, incidentColor } from './colors';

const DECISION_STATES: DecisionState[] = [
  'AUTO_APPROVED',
  'HOLD_FOR_HUMAN',
  'REJECTED_INPUT',
  'CONTENTION_ESCALATION',
  'OVERRIDE_ACTIVE',
  'MODEL_DEGRADED',
];

const PRIORITIES: Priority[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

describe('DECISION_STATE_THEME', () => {
  it('covers every DecisionState exactly once', () => {
    expect(Object.keys(DECISION_STATE_THEME).sort()).toEqual([...DECISION_STATES].sort());
  });

  it('every entry has colour, level and label', () => {
    for (const state of DECISION_STATES) {
      const t = DECISION_STATE_THEME[state];
      expect(t.color).toMatch(/^#[0-9a-f]{6}$/i);
      expect(['info', 'ok', 'warn', 'error']).toContain(t.level);
      expect(t.label).toBe(state);
    }
  });
});

describe('PRIORITY_COLOR', () => {
  it('covers every Priority exactly once', () => {
    expect(Object.keys(PRIORITY_COLOR).sort()).toEqual([...PRIORITIES].sort());
  });
});

describe('incidentColor', () => {
  it('uses the state colour for exceptional states', () => {
    expect(incidentColor('LOW', 'HOLD_FOR_HUMAN')).toBe(DECISION_STATE_THEME.HOLD_FOR_HUMAN.color);
    expect(incidentColor('CRITICAL', 'OVERRIDE_ACTIVE')).toBe(DECISION_STATE_THEME.OVERRIDE_ACTIVE.color);
  });

  it('falls back to the priority colour when auto-approved or undecided', () => {
    expect(incidentColor('HIGH', 'AUTO_APPROVED')).toBe(PRIORITY_COLOR.HIGH);
    expect(incidentColor('CRITICAL')).toBe(PRIORITY_COLOR.CRITICAL);
  });

  it('returns a neutral colour when nothing is known', () => {
    expect(incidentColor()).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
