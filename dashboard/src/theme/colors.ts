import type { DecisionState } from '../types/api';
import type { Priority } from '../types/api';

// Single source of truth for incident colours. Hex values match the Tailwind -400
// classes the Command tab's badges use (IncidentInspector), so the Command map,
// the City Ops scene and the badges all show the same priority/state in the same colour.
export const PRIORITY_COLOR: Record<Priority, string> = {
  LOW: '#60a5fa',
  MEDIUM: '#facc15',
  HIGH: '#fbbf24',
  CRITICAL: '#f87171',
};

export type LogLevel = 'info' | 'ok' | 'warn' | 'error';

export const DECISION_STATE_THEME: Record<DecisionState, { color: string; level: LogLevel; label: string }> = {
  AUTO_APPROVED: { color: '#34d399', level: 'ok', label: 'AUTO_APPROVED' },
  HOLD_FOR_HUMAN: { color: '#c084fc', level: 'warn', label: 'HOLD_FOR_HUMAN' },
  REJECTED_INPUT: { color: '#94a3b8', level: 'error', label: 'REJECTED_INPUT' },
  CONTENTION_ESCALATION: { color: '#fb7185', level: 'error', label: 'CONTENTION_ESCALATION' },
  OVERRIDE_ACTIVE: { color: '#22d3ee', level: 'warn', label: 'OVERRIDE_ACTIVE' },
  MODEL_DEGRADED: { color: '#fb923c', level: 'warn', label: 'MODEL_DEGRADED' },
};

/** Marker colour for an incident: exceptional states win, otherwise its priority. */
export function incidentColor(priority?: Priority, state?: DecisionState): string {
  if (state && state !== 'AUTO_APPROVED') return DECISION_STATE_THEME[state].color;
  return priority ? PRIORITY_COLOR[priority] : '#94a3b8';
}