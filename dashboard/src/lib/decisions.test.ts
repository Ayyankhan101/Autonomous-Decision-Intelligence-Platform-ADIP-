import { describe, expect, it } from 'vitest';
import type { DecisionRecord } from '../types/api';
import { currentDecisions, latestDecisionByIncident } from './decisions';

const dec = (decision_id: string, incident_id: string, state: string) =>
  ({ decision_id, incident_id, state }) as unknown as DecisionRecord;

describe('latestDecisionByIncident', () => {
  it('last (newest) record per incident wins: an override supersedes a HOLD', () => {
    const history = [
      dec('dec-1', 'inc-1', 'HOLD_FOR_HUMAN'),
      dec('dec-2', 'inc-2', 'AUTO_APPROVED'),
      dec('dec-3', 'inc-1', 'OVERRIDE_ACTIVE'),
    ];
    const latest = latestDecisionByIncident(history);
    expect(latest.get('inc-1')?.decision_id).toBe('dec-3');
    expect(latest.get('inc-2')?.decision_id).toBe('dec-2');
  });

  it('currentDecisions yields one entry per incident', () => {
    const history = [dec('a', 'i1', 'HOLD_FOR_HUMAN'), dec('b', 'i1', 'OVERRIDE_ACTIVE')];
    expect(currentDecisions(history).map((d) => d.decision_id)).toEqual(['b']);
  });

  it('empty history is empty', () => {
    expect(currentDecisions([])).toEqual([]);
  });
});
