import type { OpsSnapshot } from '../components/ops/opsData';
import type { AuditEntry, IncidentRecord } from '../types/api';
import { outcome } from './story';

export interface TimelineEvent {
  time: string;
  incidentId: string;
  title: string;
  detail: string;
}

/** Every report, decision, simulated movement and closing in this session, oldest first. */
export function timelineOf({ incidents, decisions, state }: Pick<OpsSnapshot, 'incidents' | 'decisions' | 'state'>): TimelineEvent[] {
  const movement = state?.execution?.events ?? [];
  return [
    ...incidents.map((incident) => ({
      time: incident.first_seen_simulated,
      incidentId: incident.incident_id,
      title: incident.incident_type.replaceAll('_', ' ') + ' reported',
      detail: incident.zone,
    })),
    ...decisions
      .filter((decision) => !decision.dry_run)
      .map((decision) => ({
        time: decision.decision_time_simulated,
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
          !movement.some((event) => event.incident_id === incident.incident_id && event.phase === 'resolved'),
      )
      .map((incident) => ({
        time: incident.latest_simulated,
        incidentId: incident.incident_id,
        title: 'Resolved',
        detail: 'Last recorded update',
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
