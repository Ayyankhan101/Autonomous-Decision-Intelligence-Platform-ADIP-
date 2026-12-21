import { useState } from 'react';
import {
  Ambulance,
  Truck,
  Shield,
  LifeBuoy,
  TrafficCone,
  LocateFixed,
} from 'lucide-react';
import type { ExecutionUnit, Resource } from '../types/api';
import { useOpsStore } from './ops/opsStore';
import { entityPos, RESOURCE_TYPE_LABEL } from './ops/opsData';
import { useTravel } from './ops/journeys';

const icons = {
  ambulance: Ambulance,
  fire_truck: Truck,
  police_unit: Shield,
  flood_response_unit: LifeBuoy,
  traffic_management_unit: TrafficCone,
};
const filters = [
  'All units',
  'Available',
  'Responding',
  'Busy',
  'Returning',
  'Unavailable',
] as const;
function status(resource: Resource, unit?: ExecutionUnit) {
  if (resource.status === 'offline' || unit?.phase === 'route_unavailable')
    return 'Unavailable';
  if (unit?.phase === 'returning') return 'Returning';
  if (resource.status === 'available') return 'Available';
  if (resource.status === 'busy') return 'Busy';
  return 'Responding';
}

export function WorkspaceFleet({
  resources,
  onFollow,
}: {
  resources: Resource[];
  onFollow: () => void;
}) {
  const travel = useTravel();
  const [filter, setFilter] = useState<(typeof filters)[number]>('All units');
  const selected = useOpsStore((s) => s.selection);
  const roster = resources
    .map((resource) => {
      const unit = travel?.execution?.units.find(
        (item) => item.resource_id === resource.resource_id,
      );
      return { resource, unit, category: status(resource, unit) };
    })
    .filter((item) => filter === 'All units' || item.category === filter);
  function focus(resource: Resource) {
    const store = useOpsStore.getState();
    const point =
      travel?.journeys.get(resource.resource_id)?.point ??
      entityPos(
        resource.lat,
        resource.lon,
        resource.zone,
        resource.resource_id,
        0.006,
      );
    store.select({ kind: 'resource', id: resource.resource_id });
    useOpsStore.setState({
      focusPoint: point,
      zoom: 3300,
      zoneFocus: null,
      following: resource.resource_id,
    });
    onFollow();
  }
  return (
    <section className="workspace-fleet" aria-label="Fleet roster">
      <label>
        Fleet availability
        <select
          value={filter}
          onChange={(event) => setFilter(event.target.value as typeof filter)}
        >
          {filters.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </label>
      {roster.length === 0 && <p>No units match this view.</p>}
      <ul>
        {roster.map(({ resource, unit, category }) => {
          const Icon = icons[resource.type];
          return (
            <li key={resource.resource_id} data-fleet-status={category}>
              <button
                className="fleet-unit"
                aria-pressed={
                  selected?.kind === 'resource' &&
                  selected.id === resource.resource_id
                }
                onClick={() =>
                  useOpsStore
                    .getState()
                    .select({ kind: 'resource', id: resource.resource_id })
                }
              >
                <Icon size={25} />
                <span>
                  <strong>{RESOURCE_TYPE_LABEL[resource.type]}</strong>
                  <small>
                    {resource.resource_id} · {resource.zone}
                  </small>
                </span>
                <em>{category}</em>
              </button>
              {(unit?.incident_id || resource.assigned_incident_id) && (
                <small>
                  {unit?.phase.replaceAll('_', ' ') ?? resource.status} ·{' '}
                  {unit?.incident_id ?? resource.assigned_incident_id}
                </small>
              )}
              {unit?.progress != null && (
                <progress
                  aria-label={resource.resource_id + ' route progress'}
                  value={unit.progress}
                  max={1}
                />
              )}
              <div className="fleet-unit-footer">
                {unit?.eta_s != null && (
                  <small>ETA {unit.eta_s}s simulated</small>
                )}
                <button onClick={() => focus(resource)}>
                  <LocateFixed size={14} />{' '}
                  {unit?.eta_s != null ? 'Follow vehicle' : 'Locate vehicle'}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
