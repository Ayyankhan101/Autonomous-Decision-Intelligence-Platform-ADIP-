import type { DecisionRecord, DecisionState, WhatIfResult } from '../types/api';

export const outcome: Record<DecisionState, string> = {
  HOLD_FOR_HUMAN: 'Human review required',
  CONTENTION_ESCALATION: 'Resource conflict escalated',
  AUTO_APPROVED: 'Approved by policy',
  REJECTED_INPUT: 'Input rejected',
  MODEL_DEGRADED: 'Model service degraded',
  OVERRIDE_ACTIVE: 'Human override recorded',
};
export const words = (value: string) =>
  value.replaceAll('_', ' ').toLowerCase();
const review = (d: DecisionRecord) =>
  d.state === 'HOLD_FOR_HUMAN' || d.state === 'CONTENTION_ESCALATION';
const resources = (d: DecisionRecord) =>
  d.recommended_resources.map(words).sort().join(', ') || 'none recorded';

export function differences(
  before: DecisionRecord | null | undefined,
  result: WhatIfResult,
) {
  const after = result.decision;
  const changes = [
    result.scenario === 'remove_one_ambulance'
      ? 'The sandbox tests removing one ambulance from the copied fleet, if present.'
      : result.scenario === 'second_emergency'
        ? 'The sandbox introduced a second emergency.'
        : 'Road closure is reserved. No road change is modeled.',
  ];
  if (
    before &&
    before.incident_id === after.incident_id &&
    result.scenario !== 'second_emergency'
  ) {
    const compare = (title: string, a: string, b: string) =>
      a === b
        ? title + ' stayed the same (' + b + ').'
        : title + ' changed from ' + a + ' to ' + b + '.';
    changes.push(
      compare('Decision', outcome[before.state], outcome[after.state]),
      compare('Priority', words(before.priority), words(after.priority)),
      compare('Recommended response', resources(before), resources(after)),
    );
    const a = before.overall_confidence,
      b = after.overall_confidence;
    changes.push(
      a == null || b == null
        ? 'Confidence could not be compared.'
        : a === b
          ? 'Confidence was unchanged.'
          : 'Confidence ' +
            (b > a ? 'rose' : 'fell') +
            ' by ' +
            Number((Math.abs(b - a) * 100).toFixed(3)) +
            ' percentage points.',
    );
    changes.push(
      review(after)
        ? review(before)
          ? 'Review is still required.'
          : 'Review became necessary.'
        : review(before)
          ? 'The scenario no longer requests review.'
          : 'Neither record requests review.',
    );
  } else
    changes.push(
      'No matching baseline decision. The scenario outcome was “' +
        outcome[after.state] +
        '”.',
    );
  changes.push(
    result.dry_run &&
      result.live_state_mutated === false &&
      result.audit_written === false
      ? 'The server reports no change to the primary simulation or audit history.'
      : 'Isolation could not be confirmed. Check the safeguards.',
  );
  return changes;
}
