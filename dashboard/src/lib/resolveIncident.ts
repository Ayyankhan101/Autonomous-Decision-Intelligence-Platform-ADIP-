import type { IncidentRecord, ResolveIncidentResponse } from '../types/api';

/** True while an incident can still be resolved (it exists and is not resolved yet). */
export function canResolveIncident(
  incident: Pick<IncidentRecord, 'lifecycle'> | null | undefined,
): boolean {
  return !!incident && incident.lifecycle !== 'resolved';
}

/**
 * True unless the incident is known to be resolved. A resolve releases its units, so a
 * decision's `assigned_resource_ids` on a resolved incident is history, not the current
 * assignment. An unknown incident makes no release claim.
 */
export function unitsAreCurrent(
  incident: Pick<IncidentRecord, 'lifecycle'> | null | undefined,
): boolean {
  return incident?.lifecycle !== 'resolved';
}

/** Overrides need an incident that is not resolved (the backend answers 409 otherwise). */
export function canOverrideIncident(
  incident: Pick<IncidentRecord, 'lifecycle'> | null | undefined,
): boolean {
  return !!incident && incident.lifecycle !== 'resolved';
}

export interface DispatchView {
  /** True when `ids` are the units the incident holds now. */
  current: boolean;
  ids: string[];
  heading: string;
  countLabel: string;
  /** Text for an empty list on a resolved incident; null leaves it to the caller. */
  emptyText: string | null;
}

/**
 * Wording for a decision's unit list. The units recorded on a resolved incident were
 * assigned at decision time and have since been released.
 */
export function dispatchView(
  incident: Pick<IncidentRecord, 'lifecycle'> | null | undefined,
  ids: string[],
): DispatchView {
  if (unitsAreCurrent(incident)) {
    return {
      current: true,
      ids,
      heading: 'Resource Dispatch Assignments',
      countLabel: `Assigned: ${ids.length}`,
      emptyText: null,
    };
  }
  return {
    current: false,
    ids,
    heading: 'Units released on resolve',
    countLabel: `Assigned at decision time: ${ids.length}`,
    emptyText: 'No units were assigned at decision time.',
  };
}

/**
 * Where focus goes when the resolve dialog closes. After a successful resolve skip the
 * opener: the "Resolve incident" button is replaced once the incident refreshes, which
 * would drop focus on the page body. Otherwise use the opener while it is on the page,
 * then the first fallback that is.
 */
export function pickFocusTarget<T extends { isConnected: boolean }>(
  resolved: boolean,
  opener: T | null | undefined,
  fallbacks: ReadonlyArray<T | null | undefined>,
): T | null {
  const candidates = resolved ? fallbacks : [opener, ...fallbacks];
  return candidates.find((node): node is T => !!node && node.isConnected) ?? null;
}

/** The resolve button stays off until both fields have content and no request is running. */
export function canSubmitResolve(operatorId: string, reason: string, submitting: boolean): boolean {
  return !submitting && operatorId.trim() !== '' && reason.trim() !== '';
}

/**
 * Turn a failed resolve call into the dialog message. `fetchJson` prefixes HTTP
 * failures with `[status]`; 409, 503 and 422 get fixed wording, the rest keep the
 * server's text.
 */
export function resolveErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  switch (/^\[(\d{3})\]/.exec(message)?.[1]) {
    case '409':
      return message.includes('no longer stands')
        ? 'This case has a newer decision. Close this window, read the case again and then resolve it.'
        : 'Incident is already resolved.';
    case '503':
      return 'Audit write failed, nothing changed.';
    case '422':
      return 'Operator ID (max 120 characters) and reason (max 1000 characters) are both required.';
    default:
      return message;
  }
}

export function formatResolveSuccess(result: ResolveIncidentResponse): string {
  const units = result.released_resource_ids;
  return units.length
    ? `Incident ${result.incident_id} resolved. Released units: ${units.join(', ')}.`
    : `Incident ${result.incident_id} resolved. No units were assigned.`;
}
