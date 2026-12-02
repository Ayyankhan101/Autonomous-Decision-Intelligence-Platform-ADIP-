/**
 * City Ops domain helpers + UI-only demo snapshot.
 * The demo data (DEMO_SNAPSHOT) is UI-only offline fallback: never imported by
 * backend code, never presented as telemetry — it always renders under the
 * amber "OFFLINE — SHOWING SEEDED DEMO DATA" banner (OpsView).
 */
import type {
  DecisionRecord,
  DecisionState,
  IncidentLifecycle,
  IncidentRecord,
  IncidentType,
  Priority,
  Resource,
  ResourceStatus,
  ResourceType,
  StatePayload,
  AuditEntry,
} from '../../types/api';
import { DECISION_STATE_THEME, PRIORITY_COLOR } from '../topology/theme';

export const LIFECYCLE_STAGES: IncidentLifecycle[] = [
  'detected',
  'validated',
  'prioritized',
  'resource_assigned',
  'active',
  'resolved',
];

export function lifecycleIndex(lifecycle: string | undefined | null): number {
  const i = LIFECYCLE_STAGES.indexOf((lifecycle ?? '') as IncidentLifecycle);
  return i >= 0 ? i : 0; // unknown → detected
}

export const RESOURCE_STATUS_META: Record<
  ResourceStatus,
  { label: string; color: string }
> = {
  available: { label: 'AVAILABLE', color: '#22c55e' },
  assigned: { label: 'ASSIGNED', color: '#38bdf8' },
  busy: { label: 'ON SCENE', color: '#f59e0b' },
  offline: { label: 'OFFLINE', color: '#64748b' },
};

export const PRIORITY_META: Record<Priority, { color: string; tone: string }> = {
  LOW: { color: PRIORITY_COLOR.LOW, tone: 'neutral' },
  MEDIUM: { color: PRIORITY_COLOR.MEDIUM, tone: 'info' },
  HIGH: { color: PRIORITY_COLOR.HIGH, tone: 'warn' },
  CRITICAL: { color: PRIORITY_COLOR.CRITICAL, tone: 'bad' },
};

export function decisionStateMeta(state: DecisionState) {
  return DECISION_STATE_THEME[state];
}

export const INCIDENT_TYPE_LABEL: Record<IncidentType, string> = {
  accident: 'Road Accident',
  fire: 'Fire',
  flood: 'Flood',
  traffic_spike: 'Traffic Surge',
};

export const RESOURCE_TYPE_LABEL: Record<ResourceType, string> = {
  ambulance: 'Ambulance',
  fire_truck: 'Fire Truck',
  police_unit: 'Police Unit',
  flood_response_unit: 'Flood Response',
  traffic_management_unit: 'Traffic Control',
};

export interface OpsKpis {
  openIncidents: number;
  unitsOnScene: number;
  autoApprovalRate: number | null; // fraction 0..1; null with no decisions
  guardrailHolds: number; // distinct incidents under guardrail control
}

export interface KpiDelta {
  dir: 'up' | 'down' | 'flat';
  text: string;
  tone: 'good' | 'bad' | 'neutral';
}

/** metric polarity: ↑ good for auto-approval; bad for open incidents & holds;
 *  units-on-scene Δ neutral (deployment pressure, not risk). */
function deltaTone(label: string, dir: 'up' | 'down'): 'good' | 'bad' | 'neutral' {
  if (label === 'UNITS ON SCENE') return 'neutral';
  const risingGood = label === 'AUTO-APPROVAL';
  return (dir === 'up') === risingGood ? 'good' : 'bad';
}

function deltaOf(cur: number, prev: number | null | undefined, label: string): KpiDelta | null {
  if (prev == null || Number.isNaN(prev)) return null;
  const d = cur - prev;
  if (Math.abs(d) < 1e-9) return { dir: 'flat', text: '±0', tone: 'neutral' };
  return {
    dir: d > 0 ? 'up' : 'down',
    text: `${d > 0 ? '+' : ''}${Math.round(d * 10) / 10}`,
    tone: deltaTone(label, d > 0 ? 'up' : 'down'),
  };
}

/** Poll-to-poll KPI deltas (open/units/auto/holds). Pure. */
export function kpiDeltasOf(
  cur: OpsKpis,
  prev: OpsKpis | null | undefined,
): Record<'open' | 'units' | 'auto' | 'holds', KpiDelta | null> {
  return {
    open: deltaOf(cur.openIncidents, prev?.openIncidents, 'OPEN INCIDENTS'),
    units: deltaOf(cur.unitsOnScene, prev?.unitsOnScene, 'UNITS ON SCENE'),
    auto: deltaOf(cur.autoApprovalRate ?? 0, prev?.autoApprovalRate ?? null, 'AUTO-APPROVAL'),
    holds: deltaOf(cur.guardrailHolds, prev?.guardrailHolds, 'GUARDRAIL HOLDS'),
  };
}

export function deriveKpis(
  incidents: IncidentRecord[],
  decisions: DecisionRecord[],
  resources: Resource[],
): OpsKpis {
  const openIncidents = incidents.filter((i) => i.lifecycle !== 'resolved').length;
  const unitsOnScene = resources.filter(
    (r) => r.status === 'busy' || (r.status === 'assigned' && r.assigned_incident_id),
  ).length;
  const auto = decisions.filter((d) => d.state === 'AUTO_APPROVED').length;
  const autoApprovalRate = decisions.length === 0 ? null : auto / decisions.length;

  const heldIncidentIds = new Set(
    decisions
      .filter(
        (d) =>
          d.state === 'HOLD_FOR_HUMAN' ||
          d.state === 'CONTENTION_ESCALATION' ||
          d.state === 'REJECTED_INPUT',
      )
      .map((d) => d.incident_id),
  );
  return { openIncidents, unitsOnScene, autoApprovalRate, guardrailHolds: heldIncidentIds.size };
}

/** Roster/scene shared filter: id, type, zone, notes, label fragments. */
export function matchesSearch(
  q: string,
  fields: Array<string | number | null | undefined>,
): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return fields.some((f) => String(f ?? '').toLowerCase().includes(needle));
}

export interface OpsSnapshot {
  state: StatePayload | null;
  incidents: IncidentRecord[];
  decisions: DecisionRecord[];
  resources: Resource[];
  auditEntries: AuditEntry[];
}

// ---- projection (identical math to data/peshawarRoads.ts + topologyStore) ----

const CEN_LAT = 34.008;
const CEN_LON = 71.578;
const SCALE = 95;

/** OpenStreetMap lat/lon → scene xz (matches roads asset + topology layout). */
export function projectLL(lat: number | null | undefined, lon: number | null | undefined): [number, number] {
  if (lat == null || lon == null || Number.isNaN(lat) || Number.isNaN(lon)) return [0, 0];
  return [(lon - CEN_LON) * SCALE, -(lat - CEN_LAT) * SCALE];
}

/** Entity scene position: exact lat/lon when present, else zone centroid jittered by id hash. */
export function entityPos(
  lat: number | null | undefined,
  lon: number | null | undefined,
  zone: string,
  id: string,
): { x: number; z: number } {
  if (lat != null && lon != null && !Number.isNaN(lat) && !Number.isNaN(lon)) {
    const [x, z] = projectLL(lat, lon);
    // entities projected outside the road viewport keep at the pad rim
    return { x: Math.max(-15.5, Math.min(15.5, x)), z: Math.max(-15.5, Math.min(15.5, z)) };
  }
  return fallbackPos(zone, id);
}

/** Zone centroid scene xz (shared by OpsScene focus logic + OpsMinimap pads). */
export function zoneCentroidXZ(zone: string): { x: number; z: number } {
  const [lat, lon] = ZONE_CENTROIDS[zone] ?? [CEN_LAT, CEN_LON];
  const [x, z] = projectLL(lat, lon);
  return { x, z };
}

function fallbackPos(zone: string, id: string): { x: number; z: number } {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  const [lat, lon] = ZONE_CENTROIDS[zone] ?? [CEN_LAT, CEN_LON];
  const [cx, cz] = projectLL(lat, lon);
  const dx = (((h & 0xff) / 0xff) - 0.5) * 4;
  const dz = ((((h >>> 8) & 0xff) / 0xff) - 0.5) * 4;
  return { x: cx + dx, z: cz + dz };
}

const ZONE_CENTROIDS: Record<string, [number, number]> = {
  central: [34.007, 71.575],
  north: [34.036, 71.565],
  south: [33.979, 71.565],
  east: [34.01, 71.64],
  west: [34.015, 71.495],
};

const T0 = new Date(Date.UTC(2026, 8, 1, 9, 0, 0)).toISOString(); // fixed seed clock

const DEMO_STATE: StatePayload = {
  // Fixed values — deterministic demo, sim clock frozen at T0 for offline UI.
  simulated_time: T0,
  running: false,
  session_seed: 42,
  scenario_seed: 7,
  incident_count: 5,
  decision_count: 5,
  open_incident_count: 5,
  available_resources: {
    ambulance: 1,
    fire_truck: 1,
    police_unit: 1,
    flood_response_unit: 2,
    traffic_management_unit: 1,
  },
  laya_mode: 'mock',
  policy_position: 'RESPONSE_TIME',
};

const DEMO_INCIDENTS: IncidentRecord[] = [
  ['INC-0001', 'bus crash on University Road', 'accident', 'central', 'active', 4, 34.005, 71.58],
  ['INC-0002', 'warehouse fire south ring', 'fire', 'south', 'resource_assigned', 2, 33.98, 71.56],
  ['INC-0003', 'monsoon street flooding', 'flood', 'east', 'active', 2, 34.02, 71.62],
  ['INC-0004', 'festival crowd', 'traffic_spike', 'west', 'prioritized', 1, 33.996, 71.54],
  ['INC-0005', 'highway pileup', 'accident', 'north', 'detected', 0, 34.04, 71.6],
].map((r, i) => {
  const [id, notes, type, zone, lifecycle, _stage, lat, lon] = r as [
    string, string, IncidentType, string, string, number, number, number,
  ];
  const first = new Date(Date.UTC(2026, 8, 1, 8, 5 + i * 7, 0)).toISOString();
  return {
    incident_id: id,
    incident_type: type,
    zone: zone as IncidentRecord['zone'],
    lifecycle: lifecycle as IncidentLifecycle,
    validation_status: i === 2 ? 'soft_flagged' : 'valid',
    first_seen_simulated: first,
    latest_simulated: T0,
    source_ids: [`src-${i + 1}`, `src-${i + 2}`],
    report_count: 1 + (i % 3),
    assigned_resource_ids: [],
    notes,
    severity_hint: i === 1 ? 'severe' : 'moderate',
    lat,
    lon,
  };
});

const DEMO_RESOURCES: Resource[] = [
  ['RES-001', 'ambulance', 'central', 'busy', 'INC-0001'],
  ['RES-002', 'fire_truck', 'south', 'busy', 'INC-0002'],
  ['RES-003', 'police_unit', 'west', 'assigned', 'INC-0004'],
  ['RES-004', 'flood_response_unit', 'east', 'busy', 'INC-0003'],
  ['RES-005', 'flood_response_unit', 'east', 'available', null],
  ['RES-006', 'traffic_management_unit', 'north', 'offline', null],
].map((r, i) => {
  const [resource_id, type, zone, status, assigned] = r as [
    string, ResourceType, string, string, string | null,
  ];
  const lon = 71.53 + 0.02 * i;
  return {
    resource_id,
    type,
    zone: zone as Resource['zone'],
    status: status as ResourceStatus,
    assigned_incident_id: assigned,
    lat: 33.99 + 0.008 * i,
    lon,
    eco_score: 60 + i,
  };
});

const DEMO_DECISIONS: DecisionRecord[] = (
  ['AUTO_APPROVED', 'AUTO_APPROVED', 'AUTO_APPROVED', 'HOLD_FOR_HUMAN', 'CONTENTION_ESCALATION'] as DecisionState[]
).map((state, i) => {
  const inc = DEMO_INCIDENTS[i];
  return {
    decision_id: `DEC-${String(i + 1).padStart(4, '0')}`,
    incident_id: inc.incident_id,
    state,
    priority: (i === 1 ? 'CRITICAL' : i > 2 ? 'HIGH' : 'MEDIUM') as Priority,
    policy_id: 'city-triage-v1',
    policy_version: '1.3.0',
    matched_rules: state === 'AUTO_APPROVED' ? ['R1.priority GREEN', 'R4.auto'] : ['R7.guardrail'],
    signals: {
      severity: { status: 'ok', prediction: inc.severity_hint ?? 'moderate', confidence: 0.72 },
      traffic: { status: 'ok', predicted_congestion_delta: 0.1 * i, confidence: 0.6 },
      data_quality: { data_quality_score: 0.9, anomaly: false, reasons: [] },
      situational_anomaly: false,
    },
    overall_confidence: 0.62 + 0.03 * i,
    recommended_resources: [],
    assigned_resource_ids: [],
    available_resource_ids: ['RES-005'],
    reasons: state === 'AUTO_APPROVED' ? ['deterministic guardrail path GREEN'] : ['guardrail hold: needs human'],
    decision_time_simulated: new Date(Date.UTC(2026, 8, 1, 8, 12 + i * 6, 0)).toISOString(),
    dry_run: false,
  } as DecisionRecord;
});

export const DEMO_SNAPSHOT: OpsSnapshot = {
  state: DEMO_STATE,
  incidents: DEMO_INCIDENTS,
  decisions: DEMO_DECISIONS,
  resources: DEMO_RESOURCES,
  auditEntries: [],
};
