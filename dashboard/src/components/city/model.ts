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
import type { Journey } from '../ops/journeys';
import { INCIDENT_TYPE_LABEL, RESOURCE_TYPE_LABEL, entityPos, matchesSearch, type OpsSnapshot } from '../ops/opsData';
import type { Finalized, Pt } from '../ops/opsRouter';
import type { OpsLayerVisibility, Selection } from '../ops/opsStore';
import type { BlendGoal } from './pose';

export interface CityInput {
  snapshot: OpsSnapshot;
  journeys: ReadonlyMap<string, Journey>;
  /** The simulation clock runs. Nothing moves while it does not. */
  running: boolean;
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
  /** The Presenter keeps routes quiet until the story reaches them. */
  quiet: boolean;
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

export interface UnitModel {
  id: string;
  type: ResourceType;
  status: ResourceStatus;
  zone: Zone;
  /** Kilometres. The latest server sample, or the station. */
  point: { x: number; z: number; heading: number | null };
  incident: string | null;
  /** The unit has a route. */
  onTrip: boolean;
  /** Not on a trip: drawn beside its station. */
  parked: boolean;
  slot: number;
  /** Set only when the unit may be drawn between two server samples. */
  blend: (BlendGoal & { track: Finalized }) | null;
  /** The server says the unit has arrived. */
  atScene: boolean;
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
}

export interface CityModel {
  pins: PinModel[];
  units: UnitModel[];
  routes: RouteModel[];
  /** Units on a trip: the ones that can be followed. */
  trips: UnitModel[];
  /** Places of open incidents and of parked vehicles, in kilometres: the scene keeps open ground there. */
  clearings: Pt[];
  live: boolean;
}

const zoneName = (zone: Zone) => ZONE_GEO.find((item) => item.id === zone)?.name ?? zone;
const MOVING = new Set(['travelling', 'returning']);
const AT_SCENE = new Set(['arrived', 'responding', 'resolved']);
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
      const mark = open ? incidentMark(decision?.priority, decision?.state) : undefined;
      const at = entityPos(incident.lat, incident.lon, incident.zone, id);
      pins.push({
        id,
        type: incident.incident_type,
        zone: incident.zone,
        x: at.x,
        z: at.z,
        open,
        priority: item.priority,
        letter: mark?.letter ?? '',
        color: open ? (mark?.color ?? '#94a3b8') : '#64748b',
        label: `${INCIDENT_TYPE_LABEL[incident.incident_type]}, ${zoneName(incident.zone)}. ${id}. ${signText(incident, item.history)}`,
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
        incident: journey?.incident || resource.assigned_incident_id || null,
        onTrip: !!track,
        parked: !track,
        slot,
        blend:
          track && simulated && input.running && MOVING.has(phase)
            ? { track, key: [input.session, id, journey.decision, phase].join('/'), target: track.total * (journey.progress ?? 0) }
            : null,
        atScene: simulated && AT_SCENE.has(phase),
        lights: journey ? !simulated || WORKING.has(phase) : false,
        selected,
        followed,
        dimmed:
          (search.trim() !== '' && !matchesSearch(search, [id, resource.zone, RESOURCE_TYPE_LABEL[resource.type]])) ||
          (zoneFocus != null && resource.zone !== zoneFocus),
        label: `${id} · ${RESOURCE_TYPE_LABEL[resource.type]} · ${resource.status}${simulated ? ' · simulated position' : journey?.point ? ' · estimated position' : resource.lat == null || resource.lon == null ? ' · place estimated from the zone' : ''}`,
      });
      if (track && journey) {
        routes.push({
          unit: id,
          incident: journey.incident || null,
          points: track.path,
          emphasised: followed || selected || (!quiet && !!selectedIncident && journey.incident === selectedIncident),
          sketch: journey.source === 'Street sketch',
        });
      }
    }
  }

  return {
    pins,
    units,
    routes,
    trips: units.filter((unit) => unit.onTrip),
    // Open ground at every open incident and beside every parked vehicle, wherever the station is.
    clearings: [...pins.filter((pin) => pin.open).map((pin) => ({ x: pin.x, z: pin.z })), ...units.filter((unit) => unit.parked).map((unit) => ({ x: unit.point.x, z: unit.point.z }))],
    live,
  };
}
