import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Box, ChevronRight, Map as MapIcon, Plus, SlidersHorizontal, X } from 'lucide-react';
import { useCan } from '../hooks/useAccess';
import {
  NO_FILTERS,
  filterCases,
  isOpenCase,
  reportsDisagree,
  type Case,
  type CaseFilters,
} from '../lib/cases';
import { isUnreadable } from '../lib/reports';
import { denyReason } from '../lib/roles';
import { ago } from '../lib/time';
import { INCIDENT_MARKS, UNIT_COLORS } from '../theme/colors';
import type { OverrideType } from '../types/api';
import { CasePanel } from './CasePanel';
import { RouteControls } from './EventRail';
import { INCIDENT_TYPE_LABEL, type OpsSnapshot } from './ops/opsData';
import { HOUSE } from './ops/stations';
import { CaseName, Empty, PriorityBadge, StatusBadge, TypeIcon } from './parts';
import { PeshawarMap, type MapPoint } from './PeshawarMap';
import { WorkspaceFleet } from './WorkspaceFleet';

export type SideView = 'incidents' | 'fleet';

interface CityOperationsProps {
  cases: Case[];
  snapshot: OpsSnapshot;
  /** The 3D scene. Without it the 2D map is shown. */
  city?: ReactNode;
  cityTools: boolean;
  onToggleCityTools: () => void;
  filters: CaseFilters;
  onFilters: (filters: CaseFilters) => void;
  side: SideView;
  onSide: (side: SideView) => void;
  caseId: string | null;
  onOpenCase: (incidentId: string | null) => void;
  newIncidentIds: string[];
  point: MapPoint | null;
  onPick: (point: MapPoint) => void;
  /** The report form is waiting for a place on the map. */
  placing: boolean;
  onReport: () => void;
  onMapView: (view: 'operations' | 'cityops') => void;
  onOverride: (incidentId: string, type?: OverrideType) => void;
  onCloseIncident: (incidentId: string) => void;
  onOpenRecord: (incidentId: string) => void;
}

const SHOW: Record<CaseFilters['show'], string> = {
  open: 'Open incidents',
  person: 'Awaiting review',
  responding: 'Units responding',
  closed: 'Closed',
  all: 'All incidents',
};
const PRIORITY: Record<CaseFilters['priority'], string> = {
  all: 'Any',
  top: 'High or critical',
  CRITICAL: 'Critical',
  HIGH: 'High',
  MEDIUM: 'Medium',
  LOW: 'Low',
};
const ZONE: Record<CaseFilters['zone'], string> = {
  all: 'All zones',
  north: 'North',
  south: 'South',
  east: 'East',
  west: 'West',
  central: 'Central',
};

/** An incident has a letter and a colour. A unit has a shape for its type and a colour for its status. */
const UNIT_SHAPES: [mark: string, label: string][] = [
  ['▲', 'Ambulance'],
  ['■', 'Fire'],
  ['●', 'Police'],
  ['◆', 'Flood'],
  ['▬', 'Traffic'],
];
const UNIT_STATUS: [status: string, label: string][] = [
  ['available', 'Ready'],
  ['assigned', 'Assigned'],
  ['busy', 'Busy'],
  ['offline', 'Offline'],
];

function House({ sign }: { sign: string }) {
  return (
    <i className="map-station" aria-hidden>
      <svg viewBox="0 0 24 34">
        <path d={HOUSE} />
      </svg>
      <b>{sign}</b>
    </i>
  );
}

function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Record<T, string>; onChange: (value: T) => void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value as T)}>
        {(Object.entries(options) as [T, string][]).map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The 2D map and the 3D city share this page, so a case, its actions and the filters stay in place. */
export function CityOperations(props: CityOperationsProps) {
  const mayReport = useCan('report');
  const { cases, snapshot, city, filters, onFilters, caseId, onOpenCase, side, onSide } = props;
  const { state, decisions, resources } = snapshot;
  const open = cases.filter(isOpenCase);
  const ready = resources.filter((unit) => unit.status === 'available').length;
  const selected = cases.find((item) => item.incident.incident_id === caseId) ?? null;
  const live = state?.feed_mode === 'live';
  // The map follows the zone filter, and always keeps the open case in sight. A report that could not
  // be read has no place: the zone on its record is a filler value.
  const onMap = open.filter(
    (item) => !isUnreadable(item.incident) && (filters.zone === 'all' || item.incident.zone === filters.zone || item === selected),
  );

  const panel = useRef<HTMLElement>(null);
  const shownId = selected?.incident.incident_id ?? null;
  const lastShownId = useRef(shownId);
  useEffect(() => {
    const left = lastShownId.current;
    lastShownId.current = shownId;
    // Closing a case removes the button that had the keyboard focus. Give it to the row the case came from.
    if (left && !shownId && document.activeElement === document.body) {
      const row = panel.current?.querySelector<HTMLElement>(`[data-case="${left}"]`);
      (row ?? panel.current?.querySelector<HTMLElement>('.side-tabs button'))?.focus();
    }
  }, [shownId]);

  return (
    <div className="px ops">
      <section className="map-card" aria-label="City map">
        <div className="map-bar">
          <Select label="Zone" value={filters.zone} options={ZONE} onChange={(zone) => onFilters({ ...filters, zone })} />
          <span className="soft command-signal">
            {open.length} open · {ready} of {resources.length} units available
          </span>
          {city && (
            <button type="button" className="btn" aria-pressed={props.cityTools} onClick={props.onToggleCityTools}>
              City tools
            </button>
          )}
          <div className="seg" role="group" aria-label="Map view">
            <button type="button" aria-pressed={!city} onClick={() => props.onMapView('operations')}>
              <MapIcon size={14} aria-hidden /> 2D Map
            </button>
            <button type="button" aria-pressed={!!city} onClick={() => props.onMapView('cityops')}>
              <Box size={14} aria-hidden /> 3D City
            </button>
          </div>
          <button type="button" className="btn primary" disabled={!mayReport} title={mayReport ? undefined : denyReason([], 'report')} aria-describedby={mayReport ? undefined : 'report-why'} onClick={props.onReport}>
            <Plus size={15} aria-hidden /> Report incident
          </button>
          {!mayReport && <span id="report-why" className="sr">{denyReason([], 'report')}</span>}
        </div>
        <div className={city ? 'map-stage in-3d' : 'map-stage'}>
          {city ?? (
            <PeshawarMap
              frameRoute
              live={live}
              point={props.point}
              onPick={mayReport ? props.onPick : undefined}
              placing={props.placing}
              onCancelPlacing={props.onReport}
              incidents={onMap.map((item) => item.incident)}
              decisions={decisions}
              resources={resources}
              selectedIncidentId={caseId}
              onSelectIncident={onOpenCase}
              newIncidentIds={props.newIncidentIds}
            />
          )}
        </div>
        {!city && (
          <div className="map-foot">
            <RouteControls />
            <details className="legend-note">
              <summary>Legend</summary>
              <dl className="legend" aria-label="Map legend">
                <div>
                  <dt>Incidents</dt>
                  {INCIDENT_MARKS.map(({ letter, color, label }) => (
                    <dd key={label}>
                      <i className="sign" style={{ background: color }} aria-hidden>
                        {letter}
                      </i>
                      {label}
                    </dd>
                  ))}
                </div>
                <div>
                  <dt>Units</dt>
                  {UNIT_SHAPES.map(([mark, label]) => (
                    <dd key={label}>
                      <i aria-hidden>{mark}</i>
                      {label}
                    </dd>
                  ))}
                  {UNIT_STATUS.map(([status, label]) => (
                    <dd key={status}>
                      <i className="dot" style={{ background: UNIT_COLORS[status] }} aria-hidden />
                      {label}
                    </dd>
                  ))}
                </div>
                <div>
                  <dt>Stations</dt>
                  <dd>
                    <House sign="▲" />
                    With the sign of the units
                  </dd>
                  <dd>
                    <House sign="3" />
                    Number of stations here, zoom in
                  </dd>
                </div>
              </dl>
              <p>Units that wait at a station are counted beside the zone name. Zoom in to see each of them.</p>
              <p>{live ? 'The places of the stations are not verified.' : 'The stations are simulated. They appear when the simulation has started.'}</p>
            </details>
          </div>
        )}
      </section>

      <aside ref={panel} className="side" aria-label={selected ? 'Selected incident' : 'Incidents and fleet'}>
        {selected ? (
          <CasePanel
            item={selected}
            snapshot={snapshot}
            onBack={() => onOpenCase(null)}
            onOverride={(type) => props.onOverride(selected.incident.incident_id, type)}
            onCloseIncident={() => props.onCloseIncident(selected.incident.incident_id)}
            onFollow={city ? undefined : () => props.onMapView('cityops')}
            onOpenRecord={() => props.onOpenRecord(selected.incident.incident_id)}
          />
        ) : (
          <>
            <div className="side-tabs">
              <button type="button" aria-pressed={side === 'incidents'} onClick={() => onSide('incidents')}>
                Incidents
              </button>
              <button type="button" aria-pressed={side === 'fleet'} onClick={() => onSide('fleet')}>
                Fleet
              </button>
            </div>
            {side === 'fleet' ? (
              <div className="side-b">
                <p className="soft">Simulated positions and availability, not vehicle GPS.</p>
                <WorkspaceFleet resources={resources} onFollow={() => props.onMapView('cityops')} />
              </div>
            ) : (
              <CaseList cases={cases} filters={filters} onFilters={onFilters} onOpenCase={onOpenCase} loaded={state !== null} clock={state?.simulated_time} newIncidentIds={props.newIncidentIds} />
            )}
          </>
        )}
      </aside>
    </div>
  );
}

function CaseList({
  cases,
  filters,
  onFilters,
  onOpenCase,
  loaded,
  clock,
  newIncidentIds,
}: Pick<CityOperationsProps, 'cases' | 'filters' | 'onFilters' | 'onOpenCase' | 'newIncidentIds'> & { loaded: boolean; clock?: string }) {
  const [expanded, setExpanded] = useState(filters.priority !== 'all' || filters.type !== 'all' || filters.text !== '');
  const list = filterCases(cases, filters);
  const active = Number(filters.priority !== 'all') + Number(filters.type !== 'all') + Number(filters.zone !== 'all') + Number(filters.text.trim() !== '');
  return (
    <>
      <div className="filter-bar">
        <Select label="Show" value={filters.show} options={SHOW} onChange={(show) => onFilters({ ...filters, show })} />
        <button type="button" className="btn" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <SlidersHorizontal size={14} aria-hidden /> Filters{active > 0 && ` (${active})`}
        </button>
      </div>
      {expanded && (
        <div className="filters">
          <label className="field wide">
            <span>Search</span>
            <input
              type="search"
              value={filters.text}
              placeholder="ID, zone, type or note"
              onChange={(event) => onFilters({ ...filters, text: event.target.value })}
            />
          </label>
          <Select label="Priority" value={filters.priority} options={PRIORITY} onChange={(priority) => onFilters({ ...filters, priority })} />
          <Select
            label="Type"
            value={filters.type}
            options={{ all: 'Any', ...INCIDENT_TYPE_LABEL }}
            onChange={(type) => onFilters({ ...filters, type })}
          />
          <button type="button" className="link" onClick={() => onFilters(NO_FILTERS)}>
            <X size={13} aria-hidden /> Clear
          </button>
        </div>
      )}
      <ul className="queue" aria-label={SHOW[filters.show]}>
        {list.map((item) => {
          const { incident } = item;
          return (
            <li key={incident.incident_id}>
              <button type="button" data-case={incident.incident_id} onClick={() => onOpenCase(incident.incident_id)}>
                <TypeIcon incident={incident} priority={item.priority} />
                <span className="q-main">
                  <b>
                    <CaseName incident={incident} />
                    {newIncidentIds.includes(incident.incident_id) && <em className="new">New</em>}
                  </b>
                  <small>
                    {incident.incident_id} · {isUnreadable(incident) ? 'time not known' : ago(incident.first_seen_simulated, clock)}
                    {incident.report_count > 1 && ` · ${incident.report_count} reports`}
                    {reportsDisagree(item) && (incident.report_count > 1 ? ' disagree' : ' · reports disagree')}
                  </small>
                  <span className="row tight">
                    <PriorityBadge priority={item.priority} />
                    <StatusBadge status={item.status} />
                  </span>
                </span>
                <ChevronRight size={16} aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
      {list.length === 0 &&
        (loaded ? (
          <Empty title={cases.length ? 'No incidents match' : 'No incidents'}>
            {cases.length ? 'Change the filters to see more.' : 'Report an incident to start. A quiet city is a normal state.'}
          </Empty>
        ) : (
          <Empty title="Waiting for data">Incidents appear here when the first update arrives.</Empty>
        ))}
    </>
  );
}
