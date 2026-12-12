import type { DecisionState } from '../types/api';
import type { Priority } from '../types/api';

// Single source of truth for incident colours. Hex values match the Tailwind -400
// classes the Command tab's badges use (IncidentInspector), so the Command map,
// the City Ops scene and the badges all show the same priority/state in the same colour.
export const PRIORITY_COLOR: Record<Priority, string> = {
  LOW: '#78b9ff',
  MEDIUM: '#f6c781',
  HIGH: '#f6a384',
  CRITICAL: '#ff725e',
};

export type LogLevel = 'info' | 'ok' | 'warn' | 'error';

export const DECISION_STATE_THEME: Record<DecisionState, { color: string; level: LogLevel; label: string }> = {
  AUTO_APPROVED: { color: '#69ece0', level: 'ok', label: 'AUTO_APPROVED' },
  HOLD_FOR_HUMAN: { color: '#ff725e', level: 'warn', label: 'HOLD_FOR_HUMAN' },
  REJECTED_INPUT: { color: '#ff725e', level: 'error', label: 'REJECTED_INPUT' },
  CONTENTION_ESCALATION: { color: '#ff725e', level: 'error', label: 'CONTENTION_ESCALATION' },
  OVERRIDE_ACTIVE: { color: '#78b9ff', level: 'warn', label: 'OVERRIDE_ACTIVE' },
  MODEL_DEGRADED: { color: '#f6c781', level: 'warn', label: 'MODEL_DEGRADED' },
};

/** Marker colour for an incident: exceptional states win, otherwise its priority. */
export function incidentColor(priority?: Priority, state?: DecisionState): string {
  if (state && state !== 'AUTO_APPROVED') return DECISION_STATE_THEME[state].color;
  return priority ? PRIORITY_COLOR[priority] : '#94a3b8';
}
