import type { Resource } from '../../types/api';
import { entityPos } from './opsData';
import type { Pt } from './opsRouter';
import { useOpsStore } from './opsStore';

/** Select a unit and keep the 3D camera on it. `point` is its simulated position while it moves. */
export function followUnit(unit: Resource, point?: { x: number; z: number } | null) {
  useOpsStore.getState().select({ kind: 'resource', id: unit.resource_id });
  useOpsStore.setState({
    focusPoint: point ?? entityPos(unit.lat, unit.lon, unit.zone, unit.resource_id, 0.006),
    zoom: 3300,
    zoneFocus: null,
    following: unit.resource_id,
  });
}

/**
 * Locks the 3D camera on a vehicle that is on a trip, with its whole route and the other ways in the picture:
 * `focusPoint.around` next to `following` asks for that. The open case stays open. False for a vehicle without a route.
 */
export function lockOnTrip(unit: { id: string; point: Pt; track: { path: readonly Pt[] } | null; others?: readonly { points: readonly Pt[] }[] }): boolean {
  if (!unit.track) return false;
  const around = [unit.track.path, ...(unit.others ?? []).map((way) => way.points)].flat();
  const { selection, select } = useOpsStore.getState();
  if (selection?.kind === 'resource' && selection.id !== unit.id) select({ kind: 'resource', id: unit.id });
  useOpsStore.setState({ focusPoint: { x: unit.point.x, z: unit.point.z, around }, zoneFocus: null, following: unit.id });
  return true;
}

/**
 * Ends that lock when the vehicle has no trip any more: released, called back, or the case was closed. The camera stays
 * where it is. `loading`: the routes are being fetched again, so for a moment no vehicle has a trip.
 */
export function endLock(units: readonly { id: string; onTrip: boolean }[], loading = false) {
  if (loading) return;
  const { following, focusPoint } = useOpsStore.getState();
  if (focusPoint?.around && units.some((unit) => unit.id === following && !unit.onTrip)) useOpsStore.setState({ following: null });
}

/**
 * Selects the open case in the scene. `refresh`: only new data arrived. It can still have the case that was open before
 * a click, and selecting that one would undo the click and its lock. So a refresh only fills in a missing selection.
 */
export function keepCase(caseId: string | null, refresh: boolean) {
  const { selection, select } = useOpsStore.getState();
  if (!caseId || selection?.kind === 'resource' || selection?.id === caseId || (refresh && selection)) return;
  select({ kind: 'incident', id: caseId });
}
