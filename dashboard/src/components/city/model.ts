/**
 * What the 3D city draws, from the polled snapshot, the journeys of the simulation and the ops store.
 * Nothing is invented here: every pin is an incident of the snapshot at its place, every vehicle is a
 * resource of the snapshot, every route is a track that the server or the router gave.
 */
import { ZONE_GEO } from '../../data/peshawarZones';
import { buildCases, isOpenCase, signText } from '../../lib/cases';
import { latestDecisionByIncident } from '../../lib/decisions';
import { isUnreadable } from '../../lib/reports';
import { incidentMark } from '../../theme/colors';
import type { IncidentRecord, IncidentType, Priority, Resource, ResourceStatus, ResourceType, Zone } from '../../types/api';
import type { Journey, Way } from '../ops/journeys';
import { INCIDENT_TYPE_LABEL, RESOURCE_TYPE_LABEL, entityPos, matchesSearch, type OpsSnapshot } from '../ops/opsData';
import type { Pt } from '../ops/opsRouter';
import type { OpsLayerVisibility, Selection } from '../ops/opsStore';
import { stationsOf, type Station } from '../ops/stations';
import type { Trip } from './place';
import type { BlendGoal } from './pose';

export interface CityInput {
  snapshot: OpsSnapshot;
  journeys: ReadonlyMap<string, Journey>;
  /** Session of the execution snapshot. A new session is a new blend. */
  session?: number;
  selection: Selection | null;
  /**
   * The open case of City Operations. When given (even as null) it is the selected incident, whatever the
   * store selection is, and a closed case is not drawn, as on the 2D map. The Presenter gives none.
   */
  caseId?: string | null;
  /** The zone filter of City Operations. A zone other than 'all' draws only its incidents and the open case. */
  zone?: string | null;
  following: string | null;
  /** The Presenter draws the route of its incident only when the story has reached the choice of a unit. */
  quiet: boolean;
  /** The incident whose priority the Presenter has not told yet: its pin has none. */
  untold?: string | null;
  layers: OpsLayerVisibility;
  resourceTypes: Record<ResourceType, boolean>;
  zoneFocus: Zone | null;
  search: string;
}

export interface PinModel {
  id: string;
  type: IncidentType;
  zone: Zone;
  /** Kilometres, the projection of the whole app. */
  x: number;
  z: number;
  open: boolean;
  priority: Priority | null;
  /** The letter of the sign, so the colour is never alone. */
  letter: string;
  color: string;
  /** The accessible name. */
  label: string;
  selected: boolean;
  dimmed: boolean;
}

/** `point`, `slot`, `track`, `back`, `row` and `rows` say where the vehicle is drawn: see `place.ts`. */
export interface UnitModel extends Trip {
  id: string;
  type: ResourceType;
  status: ResourceStatus;
  zone: Zone;
  incident: string | null;
  /** The unit has a route. */
  onTrip: boolean;
  /** Not on a trip: drawn at the kerb of its station. */
  parked: boolean;
  /** Kilometres along the track at the latest sample. */
  km: number;
  /** Set only for a trip of the simulation: it may be drawn between two server samples. */
  blend: BlendGoal | null;
  /** The words of the simulation for what the unit does, and what is left of its trip. */
  phase: string;
  metresLeft: number | null;
  /** Simulated seconds. */
  secondsLeft: number | null;
  /** The ways that were not taken: the camera shows them with the route. */
  others: Way[];
  lights: boolean;
  selected: boolean;
  followed: boolean;
  dimmed: boolean;
  label: string;
}

export interface RouteModel {
  unit: string;
  incident: string | null;
  points: Pt[];
  emphasised: boolean;
  /** A route that the client sketched on the street data, not a road route. */
  sketch: boolean;
  /** Simulated traffic on each part of the route. Empty when it is not known. */
  traffic: number[];
  /** Simulated seconds for the whole route. */
  seconds: number | null;
  /** The ways that were not taken. Only for the unit that is followed or selected: with every unit the map would be unreadable. */
  others: Way[];
}

export interface CityModel {
  pins: PinModel[];
  units: UnitModel[];
  routes: RouteModel[];
  stations: Station[];
  /** Units on a trip: the ones that can be followed. */
  trips: UnitModel[];
  /** Places of open incidents and of parked vehicles, in kilometres: the scene keeps open ground there. */
  clearings: Pt[];
  live: boolean;
}

const zoneName = (zone: Zone) => ZONE_GEO.find((item) => item.id === zone)?.name ?? zone;
const WORKING = new Set(['dispatched', 'travelling', 'arrived', 'responding']);

export function buildCityModel(input: CityInput): CityModel {
  const { snapshot, journeys, selection, following, quiet, layers, resourceTypes, zoneFocus, search } = input;
  const live = snapshot.state?.feed_mode === 'live';
  const located = (item: IncidentRecord | Resource) => !live || (item.lat != null && item.lon != null);
  const latest = latestDecisionByIncident(snapshot.decisions.filter((record) => !record.dry_run));
  const byCase = input.caseId !== undefined;
  const selectedIncident = byCase ? input.caseId! : selection?.kind === 'incident' ? selection.id : null;
  const selectedUnit = selection?.kind === 'resource' ? selection.id : null;

  // The rule of the 2D map: open cases in the zone that is filtered (and the open case). Without a case from
  // City Operations (the Presenter) the selected case is drawn even when it is closed.
  const pins: PinModel[] = [];
  if (layers.incidents) {
    for (const item of buildCases(snapshot.incidents, snapshot.decisions, snapshot.resources, snapshot.state?.execution)) {
      const { incident } = item;
      const id = incident.incident_id;
      const open = isOpenCase(item);
      if (isUnreadable(incident) || !located(incident) || (!open && (byCase || id !== selectedIncident))) continue;
      if (zoneFocus && incident.zone !== zoneFocus) continue;
      if (input.zone && input.zone !== 'all' && incident.zone !== input.zone && id !== selectedIncident) continue;
      const decision = latest.get(id);
      const told = id !== input.untold;
      const mark = open && told ? incidentMark(decision?.priority, decision?.state) : undefined;
      const at = entityPos(incident.lat, incident.lon, incident.zone, id);
      pins.push({
        id,
        type: incident.incident_type,
        zone: incident.zone,
        x: at.x,
        z: at.z,
        open,
        priority: told ? item.priority : null,
        letter: mark?.letter ?? '',
        color: open ? (mark?.color ?? '#94a3b8') : '#64748b',
        label: `${INCIDENT_TYPE_LABEL[incident.incident_type]}, ${zoneName(incident.zone)}. ${id}.${told ? ` ${signText(incident, item.history)}` : ''}`,
        selected: id === selectedIncident,
        dimmed: !matchesSearch(search, [id, incident.zone, incident.incident_type]),
      });
    }
  }

  const units: UnitModel[] = [];
  const routes: RouteModel[] = [];
  if (layers.resources) {
    const taken = new Map<string, number>();
    for (const resource of snapshot.resources) {
      if (!located(resource) || !resourceTypes[resource.type]) continue;
      const id = resource.resource_id;
      const journey = journeys.get(id);
      const track = journey?.track ?? null;
      const simulated = journey?.source === 'Simulation';
      const fallback = entityPos(resource.lat, resource.lon, resource.zone, id, 0.006);
      const point = journey?.point ?? fallback;
      const heading = journey?.point?.heading ?? null;
      const phase = journey?.reason ?? '';
      const km = track ? track.total * (journey?.progress ?? 0) : 0;
      // Units of one station each have their own place there, whether they are parked or away, so a unit that
      // leaves does not move the others.
      const station = journey?.from ?? fallback;
      const key = `${station.x.toFixed(4)},${station.z.toFixed(4)}`;
      const slot = taken.get(key) ?? 0;
      taken.set(key, slot + 1);
      const followed = following === id;
      const selected = selectedUnit === id;
      units.push({
        id,
        type: resource.type,
        status: resource.status,
        zone: resource.zone,
        point: { x: point.x, z: point.z, heading },
        track,
        back: phase === 'returning',
        row: 0,
        rows: 1,
        incident: journey?.incident || resource.assigned_incident_id || null,
        onTrip: !!track,
        parked: !track,
        slot,
        km,
        blend: track && simulated ? { key: [input.session, id, journey.incident, phase === 'returning' ? 'back' : 'out'].join('/'), target: km } : null,
        phase: simulated ? phase : '',
        metresLeft: simulated ? journey.distance : null,
        secondsLeft: simulated ? journey.duration : null,
        others: journey?.others ?? [],
        lights: journey ? !simulated || WORKING.has(phase) : false,
        selected,
        followed,
        dimmed:
          (search.trim() !== '' && !matchesSearch(search, [id, resource.zone, RESOURCE_TYPE_LABEL[resource.type]])) ||
          (zoneFocus != null && resource.zone !== zoneFocus),
        label: `${id} · ${RESOURCE_TYPE_LABEL[resource.type]} · ${resource.status}${simulated ? ' · simulated position' : journey?.point ? ' · estimated position' : resource.lat == null || resource.lon == null ? ' · place estimated from the zone' : ''}`,
      });
      const ofCase = !!selectedIncident && journey?.incident === selectedIncident;
      if (track && journey && !(quiet && ofCase)) {
        routes.push({
          unit: id,
          incident: journey.incident || null,
          points: track.path,
          emphasised: followed || selected || ofCase,
          sketch: journey.source === 'Street sketch',
          traffic: journey.traffic ?? [],
          seconds: journey.whole ?? null,
          others: followed || selected ? (journey.others ?? []) : [],
        });
      }
    }
  }

  // Vehicles that go to the same incident, or come back from it, keep their distance from each other.
  const rows = new Map<string, UnitModel[]>();
  for (const unit of units) {
    if (!unit.track) continue;
    const key = unit.incident + (unit.back ? '/back' : '/out');
    const row = rows.get(key) ?? [];
    unit.row = row.length;
    row.push(unit);
    rows.set(key, row);
  }
  for (const row of rows.values()) for (const unit of row) unit.rows = row.length;

  return {
    pins,
    units,
    routes,
    stations: stationsOf(snapshot.resources.filter((resource) => resourceTypes[resource.type]), journeys),
    trips: units.filter((unit) => unit.onTrip),
    // Open ground at every open incident and beside every parked vehicle, wherever the station is.
    clearings: [...pins.filter((pin) => pin.open).map((pin) => ({ x: pin.x, z: pin.z })), ...units.filter((unit) => unit.parked).map((unit) => ({ x: unit.point.x, z: unit.point.z }))],
    live,
  };
}
