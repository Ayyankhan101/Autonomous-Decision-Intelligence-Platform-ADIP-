import { useState, useRef } from 'react';
import { ChartColumn, Map, Route, Truck, X, SquareArrowOutUpRight } from 'lucide-react';
import { IncidentSymbol, ResponseVehicle } from './ResponseVehicle';
import type { DecisionRecord, IncidentRecord, Resource, ResourceStatus, Zone } from '../types/api';

const views = [
  { name: 'Dispatch', icon: Map },
  { name: 'Incidents', icon: Route },
  { name: 'Fleet', icon: Truck },
  { name: 'Performance', icon: ChartColumn },
] as const;

export type OperationsView = typeof views[number]['name'];

export function OperationsNav({ view, onChange }: { view: OperationsView | null; onChange: (view: OperationsView) => void }) {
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
    <small>Peshawar · Response units</small><h2>Fleet roster</h2>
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
        <tbody key={status}>{rows.map((unit, index) => <tr key={unit.resource_id} style={{ animationDelay: Math.min(index, 9) * 32 + 'ms' }}>
          <td><span className="unit-identity"><ResponseVehicle type={unit.type} />{unit.resource_id}</span></td><td>{unit.type.replaceAll('_', ' ')}</td><td>{unit.zone}</td>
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
  const [byZone, setByZone] = useState(true);
  const labels = byZone ? zones : ['accident', 'fire', 'flood', 'traffic_spike'];
  const groups = labels.map(label => {
    const items = incidents.filter(item => (byZone ? item.zone : item.incident_type) === label);
    return { label, count: items.length, assigned: items.filter(item => item.assigned_resource_ids.length).length };
  });
  const max = Math.max(1, ...groups.map(group => group.count));
  return <section className="surface-panel zone-chart">
    <div className="chart-tools">
      <h2>Open incidents by {byZone ? 'zone' : 'type'}</h2>
      <div className="ops-filters">
        <button type="button" aria-pressed={byZone} onClick={() => setByZone(true)}>By zone</button>
        <button type="button" aria-pressed={!byZone} onClick={() => setByZone(false)}>By type</button>
      </div>
    </div>
    <ul key={String(byZone)}>{groups.map(({ label, count, assigned }, index) => (
      <li key={label} title={`${assigned} assigned · ${count - assigned} without units`}><strong>{count}</strong>
        <i aria-hidden style={{ height: (count / max) * 160, animationDelay: index * 45 + 'ms',
          background: `linear-gradient(to top, #447ff1 ${100 * assigned / (count || 1)}%, #f9a34b 0)` }} />
        <span>{label.replaceAll('_', ' ')}</span>
      </li>
    ))}</ul>
    <div className="chart-key"><span>Assigned</span><span>Without units</span></div>
  </section>;
}

export function ResponseSteps({ incident, decision }: { incident: IncidentRecord; decision: DecisionRecord | null }) {
  const time = new Date(incident.first_seen_simulated);
  const stages = [
    ['Reported', Number.isNaN(time.getTime()) ? 'Time unavailable' : time.toLocaleTimeString('en-GB', { timeZone: 'UTC' }) + ' UTC'],
    ['Validation', incident.validation_status],
    ['Decision', decision?.state ?? 'No record'],
    ['Assigned units', incident.assigned_resource_ids.join(', ') || 'None'],
  ];
  return <ol className="response-steps" aria-label="Recorded response">
    {stages.map(([label, value], index) => (
      <li key={label} data-recorded={index < 2 || (index === 2 ? !!decision : incident.assigned_resource_ids.length > 0)}>
        <span>{index + 1}</span><strong>{label}</strong><small>{value.replaceAll('_', ' ')}</small>
      </li>
    ))}
  </ol>;
}

export function IncidentRegister({ incidents, decisions, onInspect }: {
  incidents: IncidentRecord[];
  decisions: Map<string, DecisionRecord>;
  onInspect: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const [detailId, setDetailId] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const detail = incidents.find(item => item.incident_id === detailId);
  const matches = incidents.filter(item => [item.incident_id, item.zone, item.incident_type, ...item.assigned_resource_ids]
    .some(field => field.replaceAll('_', ' ').toLowerCase().includes(query.trim().toLowerCase())));
  const groups = [
    { name: 'All', rows: matches },
    { name: 'Assigned', rows: matches.filter(item => item.assigned_resource_ids.length > 0) },
    { name: 'Review', rows: matches.filter(item => decisions.get(item.incident_id)?.state === 'HOLD_FOR_HUMAN') },
    { name: 'Resolved', rows: matches.filter(item => item.lifecycle === 'resolved') },
  ];
  const rows = groups.find(group => group.name === filter)!.rows;
  return <section className="ops-roster incident-register">
    <small>Peshawar · Current session</small><h2>Incident register</h2>
    <div className="roster-tools">
      <div className="ops-filters">{groups.map(group =>
        <button type="button" key={group.name} aria-pressed={group.name === filter} onClick={() => setFilter(group.name)}>
          {group.name} <span>{group.rows.length}</span>
        </button>)}</div>
      <input type="search" aria-label="Search incident register" placeholder="Search incident, zone or unit" value={query} onChange={e => setQuery(e.target.value)} />
    </div>
    <div className="surface-panel decision-table-scroll">
      <table className="decision-table">
        <thead><tr><th>Incident</th><th>Response stages</th><th>Zone</th><th>Priority</th><th>Current state</th><th>Details</th></tr></thead>
        <tbody key={filter}>{rows.map((item, index) => {
          const decision = decisions.get(item.incident_id);
          return <tr key={item.incident_id} style={{ animationDelay: Math.min(index, 9) * 32 + 'ms' }}>
            <td><span className="unit-identity"><IncidentSymbol type={item.incident_type} />{item.incident_id}</span></td>
            <td><ResponseSteps incident={item} decision={decision ?? null} /></td>
            <td>{item.zone}</td><td>{decision?.priority ?? item.severity_hint ?? '—'}</td>
            <td><span className="unit-status">{item.lifecycle.replaceAll('_', ' ')}</span></td>
            <td><button type="button" className="decision-select-button" aria-label={`View incident ${item.incident_id}`}
              onClick={() => { setDetailId(item.incident_id); dialog.current?.showModal(); }}><SquareArrowOutUpRight size={17} /></button></td>
          </tr>;
        })}</tbody>
      </table>
      {!rows.length && <p className="context-empty" role="status">No matching incidents.</p>}
    </div>
    <dialog ref={dialog} className="incident-dialog" aria-label="Incident details">
      <button type="button" className="dialog-close" aria-label="Close details" onClick={() => dialog.current?.close()}><X size={18} /></button>
      <small>Dispatch · Peshawar</small><h2>Incident details</h2>
      {detail ? <>
        <div className="dispatch-identity"><IncidentSymbol type={detail.incident_type} />
          <div><strong>{detail.incident_id}</strong><p>{detail.incident_type.replaceAll('_', ' ')} · {detail.zone}</p></div>
        </div>
        <dl>
          <div><dt>Lifecycle</dt><dd>{detail.lifecycle.replaceAll('_', ' ')}</dd></div>
          <div><dt>Priority</dt><dd>{decisions.get(detail.incident_id)?.priority ?? 'Unavailable'}</dd></div>
          <div><dt>Reports</dt><dd>{detail.report_count}</dd></div>
          <div><dt>Sources</dt><dd>{detail.source_ids.length}</dd></div>
        </dl>
        <ResponseSteps incident={detail} decision={decisions.get(detail.incident_id) ?? null} />
        {detail.lifecycle !== 'resolved' && <button className="trace-action" type="button" onClick={() => {
          dialog.current?.close();
          onInspect(detail.incident_id);
        }}>View on map</button>}
      </> : <p>Incident no longer in the current session.</p>}
    </dialog>
  </section>;
}
