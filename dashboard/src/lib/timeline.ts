import type { OpsSnapshot } from '../components/ops/opsData';
import type { AuditEntry, DecisionRecord, IncidentRecord } from '../types/api';
import { isUnreadable } from './reports';
import { outcome } from './story';

export interface TimelineEvent {
  time: string;
  incidentId: string;
  title: string;
  detail: string;
}

/** The signature or the audit record that closed a case. The incident itself keeps only the time of its last change. */
function closingOf(id: string, decisions: DecisionRecord[], auditEntries: AuditEntry[]) {
  const own = decisions.filter((decision) => decision.incident_id === id && !decision.dry_run);
  // A replay can use the id of an older incident again, but never the id of its decisions.
  const entry = auditEntries.find(
    (item) => item.action === 'INCIDENT_RESOLVED' && item.incident_id === id && own.some((decision) => decision.decision_id === item.decision_id),
  );
  if (entry) return { time: entry.timestamp, title: 'Closed by ' + entry.actor, detail: entry.reason };
  const dismissal = own.findLast((decision) => decision.override?.override_type === 'DISMISS_INCIDENT')?.override;
  return dismissal && { time: dismissal.timestamp, title: 'Closed by ' + dismissal.operator_id, detail: dismissal.reason };
}

/** Every report, decision, simulated movement and closing in this session, oldest first. */
export function timelineOf({
  incidents,
  decisions,
  state,
  auditEntries,
}: Pick<OpsSnapshot, 'incidents' | 'decisions' | 'state' | 'auditEntries'>): TimelineEvent[] {
  const movement = state?.execution?.events ?? [];
  return [
    ...incidents.map((incident) => {
      const { incident_id: incidentId } = incident;
      if (!isUnreadable(incident))
        return { time: incident.first_seen_simulated, incidentId, title: incident.incident_type.replaceAll('_', ' ') + ' reported', detail: incident.zone };
      // Its type, zone and time are filled in by the backend. The first decision has the real time.
      const first = decisions.find((decision) => decision.incident_id === incidentId && !decision.dry_run);
      return {
        time: first?.decision_time_simulated ?? incident.first_seen_simulated,
        incidentId,
        title: 'Unreadable report received',
        detail: 'Its type, place and time are not known',
      };
    }),
    ...decisions
      .filter((decision) => !decision.dry_run)
      .map((decision) => ({
        // A signed record keeps the time of the decision that it changes.
        time: decision.override?.timestamp ?? decision.decision_time_simulated,
        incidentId: decision.incident_id,
        title: (decision.override ? 'Override · ' : '') + outcome[decision.state],
        detail: [decision.decision_id, ...decision.assigned_resource_ids].join(' · '),
      })),
    ...movement.map((event) => ({
      time: event.time,
      incidentId: event.incident_id,
      title: 'Simulation · ' + event.phase.replaceAll('_', ' '),
      detail: event.resource_id + ' · ' + event.decision_id,
    })),
    ...incidents
      .filter(
        (incident) =>
          incident.lifecycle === 'resolved' &&
          !movement.some(
            (event) =>
              event.incident_id === incident.incident_id &&
              event.phase === 'resolved' &&
              decisions.some((decision) => decision.decision_id === event.decision_id),
          ),
      )
      .map((incident) => ({
        time: incident.latest_simulated,
        title: 'Closed',
        detail: 'The time of closing is not known. This is the time of the last recorded change.',
        ...closingOf(incident.incident_id, decisions, auditEntries),
        incidentId: incident.incident_id,
      })),
  ].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
}

/**
 * The audit log is newest first and outlives a reset, but a reset starts the simulated clock again, so
 * its times only compare within one session. This keeps the records back to the oldest one that belongs
 * to an incident in the snapshot.
 */
export function sessionAudit(entries: AuditEntry[], incidents: IncidentRecord[]): AuditEntry[] {
  const known = new Set(incidents.map((incident) => incident.incident_id));
  const oldest = entries.findLastIndex((entry) => entry.incident_id && known.has(entry.incident_id));
  return entries.slice(0, oldest + 1).filter((entry) => !entry.incident_id || known.has(entry.incident_id));
}
