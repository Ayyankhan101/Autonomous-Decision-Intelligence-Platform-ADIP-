import { scenarios } from '../data/civicFixtures';
import { buildGraph, finalize, nearest, routeOnGraph, type Graph, type Pt } from '../components/ops/opsRouter';
import type { DecisionRecord, DecisionState, LayaBlock, Resource, ValidationStatus, Zone } from '../types/api';

export type CivicDecision = Omit<DecisionRecord, 'laya'> & { laya?: Omit<LayaBlock, 'latency_ms'> | null };

interface Report {
  id: string;
  source: string;
  time: string;
  zone: Zone;
  lat: number;
  lon: number;
  note: string;
  validation: ValidationStatus;
}

export interface CivicUnit extends Resource {
  lat: number;
  lon: number;
  base: string;
}

export interface Scenario {
  id: string;
  title: string;
  place: string;
  reports: Report[];
  fleet: CivicUnit[];
  decision: CivicDecision;
  previews: Record<string, CivicDecision>;
}

export { scenarios };
export const tabs = ['Simulation', 'Incident map', 'Priority', 'Resources', 'Dispatch'] as const;
export type CivicTab = (typeof tabs)[number];

export const stateLabels: Record<DecisionState, string> = {
  AUTO_APPROVED: 'Approved',
  HOLD_FOR_HUMAN: 'Held for review',
  REJECTED_INPUT: 'Input rejected',
  CONTENTION_ESCALATION: 'Escalated · unit shortage',
  OVERRIDE_ACTIVE: 'Human override',
  MODEL_DEGRADED: 'Service degraded',
};

export const words = (value: string) => value.toLowerCase().replaceAll('_', ' ');
export const timestamp = (time: string) => new Date(time).toISOString().slice(11, 19) + ' UTC';

export function project(lat: number, lon: number): Pt {
  return { x: (lon - 71.578) * 95, z: (34.008 - lat) * 95 };
}

export function dispatchPlan(scenario: Scenario, graph: Graph = buildGraph()) {
  const { decision, fleet, reports } = scenario;
  const unit = fleet.find(({ resource_id }) => resource_id === decision.assigned_resource_ids[0]);
  if (decision.state !== 'AUTO_APPROVED' || !unit) return { unit: null, route: null };
  const destination = reports[0];
  const from = nearest(graph, project(unit.lat, unit.lon));
  const to = nearest(graph, project(destination.lat, destination.lon));
  const path = routeOnGraph(graph, from, to);
  const route = path && finalize(path.length === 1 ? [...path, path[0]] : path);
  if (!route) return { unit, route: null };
  const km = route.path.slice(1).reduce((total, point, i) => {
    const prior = route.path[i];
    return total + Math.hypot((point.x - prior.x) * Math.cos(34.008 * Math.PI / 180), point.z - prior.z) * 111.2 / 95;
  }, 0);
  return { unit, route: { ...route, km, minutes: km / 36 * 60 } };
}

export type DispatchPlan = ReturnType<typeof dispatchPlan>;

export const stages = [
  { label: 'Report', time: 800 },
  { label: 'Validation', time: 2250 },
  { label: 'Scoring', time: 3350 },
  { label: 'Laya proposal', time: 4450 },
  { label: 'Guardrail', time: 5650 },
  { label: 'Allocation', time: 6850 },
  { label: 'Arrival', time: 11850 },
] as const;

export const reportTime = (index: number) => stages[0].time + index * 650;
export const stageAt = (elapsed: number) => stages.findLastIndex(({ time }) => elapsed >= time);

export function lastStage(scenario: Scenario, plan: DispatchPlan) {
  if (scenario.decision.state === 'CONTENTION_ESCALATION') return 5;
  if (scenario.decision.state !== 'AUTO_APPROVED') return 4;
  return plan.route ? 6 : 5;
}

export function stageStatus(index: number, reached: number, finalStage: number) {
  if (index > finalStage) return reached >= finalStage ? 'Blocked' : 'Pending';
  if (index < reached) return 'Complete';
  return index === reached ? (reached === finalStage ? 'Complete' : 'Reached') : 'Pending';
}

export function previewDecision(scenario: Scenario, removed: string[]) {
  return removed.length ? scenario.previews[removed.toSorted().join(',')] : scenario.decision;
}

export function decisionReasons(decision: CivicDecision, fleet: CivicUnit[], removed: string[] = []) {
  const reasons = decision.reasons.map((reason) => {
    if (reason.startsWith('Policy invariant 5')) return 'Critical priority requires two independent supporting signals. The signals in this report fall short.';
    if (reason.startsWith('Laya suggested CRITICAL')) return 'Mock Laya proposed Critical. The guardrail kept the lower priority supported by the signals.';
    return reason;
  });
  const ambulances = fleet.filter((unit) => unit.type === 'ambulance');
  if (decision.laya?.suggested_needs_human_review
      && decision.laya.recommended_resource_type === 'ambulance'
      && ambulances.length && ambulances.every((unit) => unit.status !== 'available' || removed.includes(unit.resource_id))) {
    reasons.unshift('No fixture ambulance is available. Mock Laya requests human review when no ambulance is available.');
  }
  if (decision.signals.data_quality.reasons.includes('conflicting_location')) {
    reasons.unshift('Reports for the same incident point to different locations. A human must verify the location before dispatch.');
  }
  return reasons;
}

export function stageEvidence(scenario: Scenario, plan: DispatchPlan) {
  const { reports, decision: d } = scenario;
  const { source, zone, time } = reports[0];
  return [
    `${source} · ${words(zone)} · ${timestamp(time)}`,
    reports.map(({ source, zone, time, validation }) => `${source} · ${words(zone)} · ${timestamp(time)} · ${words(validation)}`).join(' / '),
    `Severity ${d.signals.severity.prediction || 'unavailable'}. Traffic delta ${d.signals.traffic.predicted_congestion_delta ?? 'unavailable'}.`,
    d.laya?.status === 'ok' ? `Mock Laya: ${d.laya.suggested_priority}, ${d.laya.suggested_needs_human_review ? 'requests review' : 'recommends proceeding'}.` : 'Laya unavailable.',
    `${stateLabels[d.state]} · ${d.priority}. ${decisionReasons(d, scenario.fleet).join(' ')}`,
    plan.unit ? `${plan.unit.resource_id} assigned from ${plan.unit.base}.` : 'No unit assigned.',
    plan.route ? `${plan.unit?.resource_id} arrived in the replay via ${plan.route.km.toFixed(2)} km of bundled road geometry.` : 'No simulated arrival.',
  ];
}

export interface AuditEvent {
  sequence: number;
  scenario: string;
  stage: string;
  detail: string;
  previousHash: string;
  hash: string;
}

async function hashEvent(event: Omit<AuditEvent, 'hash'>) {
  const fields = [event.sequence, event.scenario, event.stage, event.detail, event.previousHash];
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(fields)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function buildAudit(scenario: Scenario, plan: DispatchPlan, reached: number, previous: AuditEvent[] = []) {
  const events = [...previous];
  const evidence = stageEvidence(scenario, plan);
  for (const stage of stages.slice(events.length, reached + 1)) {
    const sequence = events.length + 1;
    const event = { sequence, scenario: scenario.id, stage: stage.label, detail: evidence[sequence - 1], previousHash: events.at(-1)?.hash ?? 'genesis' };
    events.push({ ...event, hash: await hashEvent(event) });
  }
  return events;
}

export async function verifyAudit(events: AuditEvent[]) {
  let previousHash = 'genesis';
  for (const [index, event] of events.entries()) {
    if (event.sequence !== index + 1 || event.previousHash !== previousHash || event.hash !== await hashEvent(event)) {
      return { ok: false, checked: index, failure: index + 1 };
    }
    previousHash = event.hash;
  }
  return { ok: true, checked: events.length, failure: null };
}

export async function runChecks() {
  const accident = scenarios[0];
  const conflict = scenarios.find(({ id }) => id === 'conflict')!;
  const exhausted = scenarios.find(({ id }) => id === 'exhausted')!;
  const enginePlan = dispatchPlan(accident);
  const before = JSON.stringify(accident.decision);
  const fallback = previewDecision(accident, ['A-01']);
  const scarcity = previewDecision(accident, ['A-02', 'A-01']);
  const journal = await buildAudit(accident, enginePlan, 6);
  const secondJournal = await buildAudit(accident, enginePlan, 6);
  const verification = await verifyAudit(journal);
  const tampered = await verifyAudit(journal.map((entry, index) => index === 2 ? { ...entry, detail: 'changed' } : entry));
  return [
    ['Guardrail priority', 'HIGH', accident.decision.priority],
    ['Baseline unit', 'A-01', accident.decision.assigned_resource_ids.join(', ')],
    ['Remove A-01', 'A-02', fallback?.assigned_resource_ids.join(', ')],
    ['Remove both ambulances', 'Held for review', scarcity && stateLabels[scarcity.state]],
    ['Conflicting locations', 'Held for review', stateLabels[conflict.decision.state]],
    ['Route for held dispatch', 'None', dispatchPlan(exhausted).route ? 'Route drawn' : 'None'],
    ['Approved route', 'Road path found', enginePlan.route ? 'Road path found' : 'Unavailable'],
    ['Deterministic replay', 'Same hash chain', JSON.stringify(journal) === JSON.stringify(secondJournal) ? 'Same hash chain' : 'Different chains'],
    ['Preview isolation', 'Baseline unchanged', before === JSON.stringify(accident.decision) ? 'Baseline unchanged' : 'Baseline changed'],
    ['Local hash verification', '7 verified', verification.ok ? `${verification.checked} verified` : 'Verification failed'],
    ['Altered audit entry', 'Entry 3 detected', tampered.failure ? `Entry ${tampered.failure} detected` : 'Alteration missed'],
  ].map(([label, expected, actual]) => ({ label, expected, actual: actual ?? 'Unavailable', passed: expected === actual }));
}
