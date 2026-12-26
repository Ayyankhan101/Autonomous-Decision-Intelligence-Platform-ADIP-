import { describe, expect, it } from 'vitest';
import type { DecisionRecord, IncidentRecord } from '../types/api';
import { currentDecisions, latestDecisionByIncident, openDecisions } from './decisions';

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

describe('openDecisions', () => {
  const incident = (incident_id: string, lifecycle: string) => ({ incident_id, lifecycle }) as unknown as IncidentRecord;

  it('leaves out the decision of a case that is closed, whatever its state was', () => {
    const history = [dec('a', 'i1', 'HOLD_FOR_HUMAN'), dec('b', 'i2', 'HOLD_FOR_HUMAN')];
    const incidents = [incident('i1', 'resolved'), incident('i2', 'active')];
    expect(openDecisions(history, incidents).map((d) => d.decision_id)).toEqual(['b']);
  });

  it('keeps the decision of an incident that is not in the list', () => {
    expect(openDecisions([dec('a', 'i1', 'HOLD_FOR_HUMAN')], []).map((d) => d.decision_id)).toEqual(['a']);
  });

  it('still takes only the newest decision of each case', () => {
    const history = [dec('a', 'i1', 'HOLD_FOR_HUMAN'), dec('b', 'i1', 'OVERRIDE_ACTIVE')];
    expect(openDecisions(history, [incident('i1', 'active')]).map((d) => d.decision_id)).toEqual(['b']);
  });
});
