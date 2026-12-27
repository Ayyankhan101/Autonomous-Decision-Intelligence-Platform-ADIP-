/**
 * The places that the units start from and return to. The simulation makes them up, near the middle of each
 * zone. The live fleet has fixed places in the backend, which nobody has checked. Nothing here is GPS.
 */
import { ZONE_GEO } from '../../data/peshawarZones';
import type { Resource, ResourceType, Zone } from '../../types/api';
import type { Journey } from './journeys';
import { projectLL } from './opsData';
import type { Pt } from './opsRouter';

export interface Station extends Pt {
  id: string;
  type: ResourceType;
  zone: Zone;
  simulated: boolean;
  /** The units that are based here. `home` is null when nothing says where the unit is now. */
  units: { id: string; home: boolean | null }[];
}

const SERVICE: Record<ResourceType, string> = {
  ambulance: 'Ambulance station',
  fire_truck: 'Fire station',
  police_unit: 'Police station',
  flood_response_unit: 'Flood response station',
  traffic_management_unit: 'Traffic control station',
};
/** A house that stands on its place with a point. In a box of 24 by 34, the point is at 12, 33. */
export const HOUSE = 'M12 1 23 10V24H15L12 33 9 24H1V10Z';
/** Kilometres. A unit that is nearer than this to its station is there. */
const AT_HOME = 0.005;

/** Units of one service that start at the same place share a station. */
export function stationsOf(resources: readonly Resource[], journeys: ReadonlyMap<string, Journey>): Station[] {
  const stations = new Map<string, Station>();
  for (const { resource_id, type, zone, lat, lon } of resources) {
    const journey = journeys.get(resource_id);
    const simulated = journey?.source === 'Simulation';
    if (!simulated && (lat == null || lon == null)) continue;
    const [x, z] = simulated ? [journey.from.x, journey.from.z] : projectLL(lat, lon);
    const at = journey?.point;
    const home = simulated && at ? journey.reason !== 'dispatched' && Math.hypot(at.x - x, at.z - z) < AT_HOME : null;
    const id = [type, zone, x.toFixed(3), z.toFixed(3)].join('/');
    const station = stations.get(id) ?? { id, type, zone, x, z, simulated, units: [] };
    station.units.push({ id: resource_id, home });
    stations.set(id, station);
  }
  return [...stations.values()];
}

const made = (simulated: boolean) => (simulated ? 'simulated' : 'place not verified');

/** The name that stands by a station on the 3D city. */
export const stationName = ({ type, simulated }: Pick<Station, 'type' | 'simulated'>) => `${SERVICE[type]} (${made(simulated)})`;

export function stationText({ type, zone, simulated, units }: Station): string {
  const place = `${SERVICE[type]}, ${ZONE_GEO.find((item) => item.id === zone)?.name ?? zone} (${made(simulated)})`;
  const names = units.map((unit) => unit.id.toUpperCase());
  if (units.some((unit) => unit.home === null)) return `${place} · Based here: ${names.join(', ')}`;
  if (units.length === 1) return `${place} · ${names[0]} is ${units[0].home ? 'in now' : 'out'}`;
  return `${place} · ${units.filter((unit) => unit.home).length} of ${units.length} units in now · ${units.map((unit, i) => `${names[i]} ${unit.home ? 'in' : 'out'}`).join(', ')}`;
}

/** Puts each item into the group of the first one that it is near to. */
export function groupNear<T>(items: readonly T[], near: (first: T, item: T) => boolean): T[][] {
  const groups: T[][] = [];
  for (const item of items) {
    const group = groups.find(([first]) => near(first, item));
    if (group) group.push(item);
    else groups.push([item]);
  }
  return groups;
}
