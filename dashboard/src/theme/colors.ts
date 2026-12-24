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

/** Marker colour of a unit on the map, by its status. */
export const UNIT_COLORS: Record<string, string> = {
  available: '#34d399',
  assigned: '#22d3ee',
  busy: '#fbbf24',
  offline: '#64748b',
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

export interface IncidentMark {
  letter: string;
  color: string;
  label: string;
}
const PRIORITY_MARK: Record<Priority, IncidentMark> = {
  CRITICAL: { letter: 'C', color: PRIORITY_COLOR.CRITICAL, label: 'Critical' },
  HIGH: { letter: 'H', color: PRIORITY_COLOR.HIGH, label: 'High' },
  MEDIUM: { letter: 'M', color: PRIORITY_COLOR.MEDIUM, label: 'Medium' },
  LOW: { letter: 'L', color: PRIORITY_COLOR.LOW, label: 'Low' },
};
const STATE_MARK: Record<Exclude<DecisionState, 'AUTO_APPROVED'>, IncidentMark> = {
  HOLD_FOR_HUMAN: { letter: '?', color: DECISION_STATE_THEME.HOLD_FOR_HUMAN.color, label: 'On hold' },
  CONTENTION_ESCALATION: { letter: '!', color: DECISION_STATE_THEME.CONTENTION_ESCALATION.color, label: 'No free unit' },
  OVERRIDE_ACTIVE: { letter: 'P', color: DECISION_STATE_THEME.OVERRIDE_ACTIVE.color, label: 'Changed by a person' },
  REJECTED_INPUT: { letter: '×', color: DECISION_STATE_THEME.REJECTED_INPUT.color, label: 'Rejected' },
  MODEL_DEGRADED: { letter: '–', color: DECISION_STATE_THEME.MODEL_DEGRADED.color, label: 'Model missing' },
};
/** Every sign an open incident can have on the map. The map draws them and the legend lists them. */
export const INCIDENT_MARKS: readonly IncidentMark[] = [...Object.values(PRIORITY_MARK), ...Object.values(STATE_MARK)];

/** The sign of an incident: exceptional states win, otherwise its priority. The letter is there for people who do not see the colour. */
export function incidentMark(priority?: Priority, state?: DecisionState): IncidentMark | undefined {
  if (state && state !== 'AUTO_APPROVED') return STATE_MARK[state];
  return priority && PRIORITY_MARK[priority];
}