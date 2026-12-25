import type { DecisionRecord, IncidentRecord } from '../types/api';
import { latestDecisionByIncident } from './decisions';

/**
 * Why an open override form can no longer be signed, or null when it still can. The form stays on
 * the decision it was opened for: the snapshot changes every 1.5 seconds, and a signed reason must
 * never move to another incident or to a decision the operator has not seen.
 */
export function overrideBlock(
  target: DecisionRecord,
  incidents: readonly IncidentRecord[],
  decisions: readonly DecisionRecord[],
): string | null {
  const id = target.incident_id;
  const incident = incidents.find((item) => item.incident_id === id);
  if (!incident) return `${id} is no longer in the system, so this form cannot be signed.`;
  if (incident.lifecycle === 'resolved') return `${id} closed while this form was open, so it cannot be signed.`;
  const latest = latestDecisionByIncident(decisions.filter((record) => !record.dry_run)).get(id);
  if (latest && latest.decision_id !== target.decision_id)
    return `There is a newer decision for ${id}. Copy your text, close this form and open it again to see that decision first.`;
  return null;
}
