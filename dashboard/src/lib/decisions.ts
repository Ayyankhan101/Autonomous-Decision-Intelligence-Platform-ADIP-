import type { DecisionRecord, IncidentRecord } from '../types/api';

/**
 * The API returns decisions append-ordered (oldest first), and an override adds a
 * NEW record for the same incident. So the LAST record per incident is current;
 * taking the first one shows a superseded decision (e.g. a HOLD after override).
 */
export function latestDecisionByIncident(
  decisions: readonly DecisionRecord[],
): Map<string, DecisionRecord> {
  const latest = new Map<string, DecisionRecord>();
  for (const d of decisions) latest.set(d.incident_id, d);
  return latest;
}

/** Current decision per incident (one entry per incident). */
export function currentDecisions(decisions: readonly DecisionRecord[]): DecisionRecord[] {
  return [...latestDecisionByIncident(decisions).values()];
}

/**
 * Current decision per incident, for the incidents that are still open. A case that was closed is not waiting for
 * anybody, whatever state its last decision has. An incident that is not in the list is kept.
 */
export function openDecisions(decisions: readonly DecisionRecord[], incidents: readonly IncidentRecord[]): DecisionRecord[] {
  const closed = new Set(incidents.filter((incident) => incident.lifecycle === 'resolved').map((incident) => incident.incident_id));
  return currentDecisions(decisions).filter((decision) => !closed.has(decision.incident_id));
}
