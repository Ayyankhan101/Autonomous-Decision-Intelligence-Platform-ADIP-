import type { DecisionState } from '../types/api';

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
