import { describe, expect, it } from 'vitest';
import type { DecisionState, Priority } from '../types/api';
import { DECISION_STATE_THEME, INCIDENT_MARKS, PRIORITY_COLOR, incidentMark } from './colors';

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

describe('incidentMark', () => {
  it('uses the state colour for exceptional states', () => {
    expect(incidentMark('LOW', 'HOLD_FOR_HUMAN')?.color).toBe(DECISION_STATE_THEME.HOLD_FOR_HUMAN.color);
    expect(incidentMark('CRITICAL', 'OVERRIDE_ACTIVE')?.color).toBe(DECISION_STATE_THEME.OVERRIDE_ACTIVE.color);
  });

  it('falls back to the priority colour when auto-approved or undecided', () => {
    expect(incidentMark('HIGH', 'AUTO_APPROVED')?.color).toBe(PRIORITY_COLOR.HIGH);
    expect(incidentMark('CRITICAL')?.color).toBe(PRIORITY_COLOR.CRITICAL);
  });

  it('gives every marker its own letter, so the legend does not depend on colour', () => {
    const letters = INCIDENT_MARKS.map((mark) => mark.letter);
    expect(new Set(letters).size).toBe(letters.length);
    for (const state of DECISION_STATES)
      for (const priority of PRIORITIES) expect(INCIDENT_MARKS).toContain(incidentMark(priority, state));
  });

  it('gives no sign when nothing is known, so the map uses a neutral colour', () => {
    expect(incidentMark()).toBeUndefined();
  });
});
