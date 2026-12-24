import type { Resource } from '../../types/api';
import { entityPos } from './opsData';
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
