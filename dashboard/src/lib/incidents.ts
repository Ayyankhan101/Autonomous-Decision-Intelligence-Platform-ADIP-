import type { IncidentRecord } from '../types/api';

type IncidentSelection = Pick<IncidentRecord, 'incident_id' | 'lifecycle'>;

/** `readingId` is an incident whose record a person opened. It stays selected after it closes. */
export function chooseDefaultIncidentId(
  incidents: IncidentSelection[],
  selectedId: string | null,
  readingId: string | null = null,
): string | null {
  if (selectedId && incidents.some((incident) => incident.incident_id === selectedId && (incident.lifecycle !== 'resolved' || selectedId === readingId))) {
    return selectedId;
  }
  const newestOpen = [...incidents].reverse().find((incident) => incident.lifecycle !== 'resolved');
  return newestOpen?.incident_id ?? incidents.at(-1)?.incident_id ?? null;
}
