import type { IncidentRecord } from '../types/api';

type IncidentSelection = Pick<IncidentRecord, 'incident_id' | 'lifecycle'>;

export function filterOpenIncidents<T extends IncidentSelection>(incidents: T[]): T[] {
  return incidents.filter((incident) => incident.lifecycle !== 'resolved');
}

export function chooseDefaultIncidentId(
  incidents: IncidentSelection[],
  selectedId: string | null,
): string | null {
  if (selectedId && incidents.some((incident) => incident.incident_id === selectedId && incident.lifecycle !== 'resolved')) {
    return selectedId;
  }
  const newestOpen = [...incidents].reverse().find((incident) => incident.lifecycle !== 'resolved');
  return newestOpen?.incident_id ?? incidents.at(-1)?.incident_id ?? null;
}
