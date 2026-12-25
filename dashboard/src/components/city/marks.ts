import { Ambulance, Car, Flame, LifeBuoy, Shield, TrafficCone, Truck, Waves } from 'lucide-react';
import { ZONE_GEO } from '../../data/peshawarZones';
import type { IncidentType, ResourceType } from '../../types/api';

/** One icon per incident type and per unit type, for the pins, the marks and the lists of the 3D city. */
export const TYPE_ICONS = { accident: Car, fire: Flame, flood: Waves, traffic_spike: TrafficCone } satisfies Record<IncidentType, typeof Car>;
export const UNIT_ICONS = {
  ambulance: Ambulance,
  fire_truck: Truck,
  police_unit: Shield,
  flood_response_unit: LifeBuoy,
  traffic_management_unit: TrafficCone,
} satisfies Record<ResourceType, typeof Car>;

export const zoneName = (id: string) => ZONE_GEO.find((zone) => zone.id === id)?.name ?? id;
