import { useState } from 'react';
import { ChartColumn, MapPinned, Truck } from 'lucide-react';
import type { IncidentRecord, Resource, ResourceStatus, Zone } from '../types/api';

const views = [
  { name: 'Dispatch', icon: MapPinned },
  { name: 'Fleet', icon: Truck },
  { name: 'Performance', icon: ChartColumn },
] as const;

export type OperationsView = typeof views[number]['name'];

export function OperationsNav({ view, onChange }: { view: OperationsView; onChange: (view: OperationsView) => void }) {
  return <nav aria-label="Operations views" className="ops-nav">
    {views.map(({ name, icon: Icon }) => (
      <button type="button" key={name} aria-pressed={view === name} onClick={() => onChange(name)}>
        <Icon size={17} aria-hidden />{name}
      </button>
    ))}
  </nav>;
}

const statuses: ('all' | ResourceStatus)[] = ['all', 'available', 'assigned', 'busy', 'offline'];

export function FleetRoster({ resources, onInspect }: { resources: Resource[]; onInspect: (id: string) => void }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<typeof statuses[number]>('all');
  const matches = resources.filter(unit =>
    [unit.resource_id, unit.type.replaceAll('_', ' '), unit.zone, unit.assigned_incident_id]
      .some(value => value?.toLowerCase().includes(search.trim().toLowerCase())));
  const rows = matches.filter(unit => status === 'all' || unit.status === status);
  return <section aria-label="Fleet roster" className="ops-roster">
    <h2>Fleet roster</h2>
    <div className="roster-tools">
      <div className="ops-filters">{statuses.map(key => (
        <button type="button" key={key} aria-pressed={key === status} onClick={() => setStatus(key)}>
          {key} <span>{key === 'all' ? matches.length : matches.filter(unit => unit.status === key).length}</span>
        </button>
      ))}</div>
      <input type="search" aria-label="Search fleet" placeholder="Search unit, zone or incident" value={search} onChange={event => setSearch(event.target.value)} />
    </div>
    <div className="surface-panel decision-table-scroll">
      <table className="decision-table">
        <thead><tr><th>Unit</th><th>Response type</th><th>Zone</th><th>Status</th><th>Assigned incident</th></tr></thead>
        <tbody>{rows.map(unit => <tr key={unit.resource_id}>
          <td>{unit.resource_id}</td><td>{unit.type.replaceAll('_', ' ')}</td><td>{unit.zone}</td>
          <td><span className="unit-status" data-status={unit.status}>{unit.status}</span></td>
          <td>{unit.assigned_incident_id
            ? <button type="button" className="decision-select-button" onClick={() => onInspect(unit.assigned_incident_id!)}>{unit.assigned_incident_id}</button>
            : '—'}</td>
        </tr>)}</tbody>
      </table>
      {!rows.length && <p className="context-empty" role="status">{resources.length ? 'No matching units.' : 'No units reported.'}</p>}
    </div>
  </section>;
}

const zones: Zone[] = ['north', 'south', 'east', 'west', 'central'];

export function ZoneChart({ incidents }: { incidents: IncidentRecord[] }) {
  const counts = zones.map(zone => incidents.filter(incident => incident.zone === zone).length);
  const max = Math.max(1, ...counts);
  return <section className="surface-panel zone-chart">
    <h2>Open incidents by zone</h2>
    <ul>{zones.map((zone, index) => (
      <li key={zone}><strong>{counts[index]}</strong>
        <i aria-hidden style={{ height: (counts[index] / max) * 160 }} />
        <span>{zone}</span>
      </li>
    ))}</ul>
  </section>;
}
