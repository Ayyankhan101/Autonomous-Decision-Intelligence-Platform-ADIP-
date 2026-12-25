import type { Resource } from '../types/api';

/** A unit is deployed while the pool says it is assigned or busy. Pool status is the truth. */
export function isDeployed(unit: Pick<Resource, 'status'>): boolean {
  return unit.status === 'assigned' || unit.status === 'busy';
}

/**
 * The incident a unit is deployed to. Decision history (`decisionIncidentId`) only fills
 * in for a unit the pool still holds: a unit released by a resolve is not deployed, even
 * though an old decision names it.
 */
export function deployedIncidentId(
  unit: Pick<Resource, 'status' | 'assigned_incident_id'>,
  decisionIncidentId?: string,
): string | undefined {
  if (!isDeployed(unit)) return undefined;
  return unit.assigned_incident_id || decisionIncidentId || undefined;
}
