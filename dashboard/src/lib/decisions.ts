import type { DecisionRecord } from '../types/api';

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
