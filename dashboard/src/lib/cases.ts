import type {
  AuditEntry,
  DecisionRecord,
  ExecutionSnapshot,
  ExecutionUnit,
  IncidentRecord,
  IncidentType,
  Priority,
  Resource,
  Zone,
} from '../types/api';
import { incidentMark } from '../theme/colors';
import { isUnreadable } from './reports';
import { isDeployed } from './unitAssignment';

/**
 * Where one incident stands, in the operator's terms. The API has no such field: it is derived
 * here once, so the Dashboard, the list and the case panel can never disagree.
 */
export type CaseStatus =
  | 'assessing' // no decision yet
  | 'held' // policy stopped automatic dispatch
  | 'shortage' // every suitable unit was busy
  | 'rejected' // the report failed validation
  | 'no_unit' // open, decided, and nobody is coming
  | 'no_dispatch' // policy sends nobody at Low priority
  | 'stuck' // a unit is reserved but the simulation cannot move it
  | 'assigned' // a unit is reserved, no movement to show
  | 'travelling'
  | 'on_scene'
  | 'closed';

export const CASE_STATUS_LABEL: Record<CaseStatus, string> = {
  assessing: 'Being assessed',
  held: 'Awaiting review',
  shortage: 'No free unit',
  rejected: 'Report rejected',
  no_unit: 'No unit assigned',
  no_dispatch: 'No dispatch',
  stuck: 'Unit not moving',
  assigned: 'Unit assigned',
  travelling: 'On the way',
  on_scene: 'On scene',
  closed: 'Closed',
};

export interface Case {
  incident: IncidentRecord;
  /** Every live record of this case, oldest first. */
  history: DecisionRecord[];
  /** The newest record. Overrides must name it, and it carries the current priority. */
  decision: DecisionRecord | null;
  /** The record that decides whether units may move. It differs from `decision` after a priority change. */
  ruling: DecisionRecord | null;
  /** The newest record that policy itself wrote. A signed override copies its fields and changes the outcome. */
  policy: DecisionRecord | null;
  /** Units the pool says are held for this incident. The incident's own list can be out of date. */
  units: Resource[];
  /** Simulated movement of those units. Empty when simulated travel is off. */
  movement: ExecutionUnit[];
  status: CaseStatus;
  needsPerson: boolean;
  priority: Priority | null;
}

const NEEDS_PERSON: ReadonlySet<CaseStatus> = new Set(['held', 'shortage', 'rejected', 'no_unit', 'stuck']);
const RESPONDING: ReadonlySet<CaseStatus> = new Set(['assigned', 'travelling', 'on_scene']);
const PRIORITY_RANK: Record<Priority, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
const MODEL_FAILURE_RULE ='R-MODEL-FAILURE-HOLD-01';

/**
 * The record that decides whether units may move. A priority change only edits a decision, so the
 * one before it still rules. The backend applies the same rule (`approved` in execution.py).
 */
const rulingDecision = (history: readonly DecisionRecord[]) =>
  history.findLast((record) => record.override?.override_type !== 'CHANGE_PRIORITY') ?? null;

/** A rejected report never reaches the models. A good report that follows it does, and is still rejected as a case. */
export const modelsRan = (record: DecisionRecord) => record.signals.severity.status !== 'invalid_input' || record.laya != null;

/** The newest answers of the models. After a rejected report they are in an earlier record than the newest. */
export const assessedRecord = ({ history }: Case) => history.findLast((record) => !record.override && modelsRan(record)) ?? null;
/** The newest record in which policy judged a usable report. */
export const judgedRecord = ({ history }: Case) => history.findLast((record) => !record.override && record.state !== 'REJECTED_INPUT') ?? null;

/**
 * The record that compared units. Only policy and an assignment by a person do that; the other signed
 * records copy the result or drop it. A later hold makes an older comparison void. For a rejected case
 * the backend records an assignment with an empty comparison, because it compares nothing then.
 */
export function comparisonRecord(item: Case): DecisionRecord | null {
  const { history } = item;
  const found = history.findLastIndex(
    ({ unit_review, override }) =>
      unit_review && (!override || (override.override_type === 'ASSIGN_RESOURCES' && override.previous_state !== 'REJECTED_INPUT')),
  );
  const judged = judgedRecord(item);
  return found >= 0 && judged && found >= history.indexOf(judged) ? history[found] : null;
}

export function isHeld(ruling: DecisionRecord): boolean {
  const type = ruling.override?.override_type;
  return (
    ruling.state === 'HOLD_FOR_HUMAN' ||
    type === 'ESCALATE_TO_HUMAN' ||
    type === 'MARK_DATA_UNTRUSTED' ||
    // The same state also covers a missing Laya answer, which does not stop a dispatch.
    (ruling.state === 'MODEL_DEGRADED' && ruling.matched_rules.includes(MODEL_FAILURE_RULE))
  );
}

function statusOf(
  incident: IncidentRecord,
  history: readonly DecisionRecord[],
  units: Resource[],
  movement: ExecutionUnit[],
): CaseStatus {
  if (incident.lifecycle === 'resolved') return 'closed';
  if (incident.validation_status === 'hard_rejected') return 'rejected';
  const ruling = rulingDecision(history);
  if (!ruling) return 'assessing';
  if (ruling.state === 'REJECTED_INPUT') return 'rejected';
  // A hold or a shortage comes first: a unit from an earlier decision can still be reserved.
  if (isHeld(ruling)) return 'held';
  if (ruling.state === 'CONTENTION_ESCALATION') return 'shortage';
  if (units.length === 0) {
    if (ruling.override?.override_type === 'ASSIGN_RESOURCES' && ruling.assigned_resource_ids.length === 0) return 'shortage';
    const stillLow = history[history.length - 1].priority === 'LOW';
    return stillLow && !ruling.override && ruling.assigned_resource_ids.length === 0 ? 'no_dispatch' : 'no_unit';
  }
  // The case closes only when every unit has finished, so the least advanced unit counts.
  const phases = movement.map((unit) => unit.phase);
  if (phases.some((phase) => phase === 'route_unavailable' || phase === 'cancelled')) return 'stuck';
  if (phases.some((phase) => phase === 'dispatched' || phase === 'travelling')) return 'travelling';
  if (phases.length && phases.every((phase) => phase === 'arrived' || phase === 'responding')) return 'on_scene';
  return 'assigned';
}

export function buildCases(
  incidents: readonly IncidentRecord[],
  decisions: readonly DecisionRecord[],
  resources: readonly Resource[],
  execution?: ExecutionSnapshot | null,
): Case[] {
  const histories = new Map<string, DecisionRecord[]>();
  for (const record of decisions) {
    // A dry-run record belongs to a sandbox and never describes the live case.
    if (record.dry_run) continue;
    const history = histories.get(record.incident_id);
    if (history) history.push(record);
    else histories.set(record.incident_id, [record]);
  }
  return incidents.map((incident) => {
    const id = incident.incident_id;
    const history = histories.get(id) ?? [];
    const decision = history[history.length - 1] ?? null;
    const units = resources.filter((unit) => isDeployed(unit) && unit.assigned_incident_id === id);
    const held = new Set(units.map((unit) => unit.resource_id));
    const movement = execution?.enabled
      ? execution.units.filter((unit) => unit.incident_id === id && held.has(unit.resource_id))
      : [];
    const status = statusOf(incident, history, units, movement);
    return {
      incident,
      history,
      decision,
      ruling: rulingDecision(history),
      policy: history.findLast((record) => !record.override) ?? null,
      units,
      movement,
      status,
      needsPerson: NEEDS_PERSON.has(status),
      priority: decidedPriority(history),
    };
  });
}

/**
 * The priority that policy or a person decided. Policy stores Low as a filler when it refuses a report and when the
 * severity model failed, and a signed override that does not change the priority keeps that filler.
 */
export function decidedPriority(history: readonly DecisionRecord[]): Priority | null {
  const newest = history[history.length - 1];
  if (!newest) return null;
  const ruled = history.findLastIndex((record) => !record.override);
  if (history.slice(ruled + 1).some((record) => record.override?.override_type === 'CHANGE_PRIORITY')) return newest.priority;
  const policy = history[ruled];
  const filler = policy?.state === 'REJECTED_INPUT' || (policy?.state === 'MODEL_DEGRADED' && policy.signals?.severity?.status !== 'ok');
  return filler ? null : newest.priority;
}

/** Says the letter of a marker in words, on the 2D map and in the 3D city. */
export function signText(incident: IncidentRecord, history: readonly DecisionRecord[]): string {
  if (incident.lifecycle === 'resolved') return 'Closed';
  const newest = history[history.length - 1];
  if (!newest) return 'No decision yet';
  const decided = decidedPriority(history);
  const priority = decided ? `${incidentMark(decided)?.label} priority` : 'priority not set';
  return newest.state === 'AUTO_APPROVED' ? priority : `${incidentMark(newest.priority, newest.state)?.label}, ${priority}`;
}

/** Cases a person must act on come first, then the highest priority, then the newest report. */
export function compareCases(a: Case, b: Case): number {
  return (
    Number(b.needsPerson) - Number(a.needsPerson) ||
    (a.priority ? PRIORITY_RANK[a.priority] : 4) - (b.priority ? PRIORITY_RANK[b.priority] : 4) ||
    Date.parse(b.incident.first_seen_simulated) - Date.parse(a.incident.first_seen_simulated) ||
    b.incident.incident_id.localeCompare(a.incident.incident_id)
  );
}

export const isOpenCase = (item: Case) => item.status !== 'closed';
export const isTopPriority = (item: Case) => item.priority === 'CRITICAL' || item.priority === 'HIGH';

/** The audit records of a case. A replay can use the id of an older incident again, but never the id of its decisions. */
export const auditOf = ({ incident, history }: Case, entries: AuditEntry[]) =>
  entries.filter(
    (entry) =>
      entry.incident_id === incident.incident_id &&
      (!entry.decision_id || history.some((record) => record.decision_id === entry.decision_id)),
  );

/** The conflict codes of the backend (`jevcity/ingestion/correlate.py`). */
const CONFLICT: Record<string, string> = {
  contradictory_reports: 'how serious it is',
  conflicting_injury_count: 'the injuries',
  conflicting_location: 'the zone',
  conflicting_road_segment: 'the road',
};
/** What the reports of one incident disagree about. Empty when the data-quality check found no conflict. */
export const conflictsIn = (record: DecisionRecord | null): string[] =>
  (record?.signals.data_quality.reasons ?? []).flatMap((reason) => CONFLICT[reason] ?? []);
/** Read from the newest record that compared the reports. A rejected report leaves a newer record that did not. */
export const disagreements = (item: Case): string[] => conflictsIn(assessedRecord(item));
export const reportsDisagree = (item: Case) => disagreements(item).length > 0;

export interface CaseFilters {
  show: 'open' | 'person' | 'responding' | 'closed' | 'all';
  priority: Priority | 'top' | 'all';
  type: IncidentType | 'all';
  zone: Zone | 'all';
  text: string;
}

export const NO_FILTERS: CaseFilters = { show: 'open', priority: 'all', type: 'all', zone: 'all', text: '' };

export function filterCases(cases: readonly Case[], filters: CaseFilters): Case[] {
  const text = filters.text.trim().toLowerCase();
  return cases
    .filter((item) => {
      switch (filters.show) {
        case 'open':
          return isOpenCase(item);
        case 'person':
          return item.needsPerson;
        case 'responding':
          return RESPONDING.has(item.status);
        case 'closed':
          return !isOpenCase(item);
        default:
          return true;
      }
    })
    .filter(
      (item) =>
        (filters.priority === 'all' ||
          (filters.priority === 'top' ? isTopPriority(item) : item.priority === filters.priority)) &&
        (filters.type === 'all' || (!isUnreadable(item.incident) && item.incident.incident_type === filters.type)) &&
        (filters.zone === 'all' || (!isUnreadable(item.incident) && item.incident.zone === filters.zone)) &&
        (!text ||
          (isUnreadable(item.incident)
            ? [item.incident.incident_id, 'unreadable report']
            : [item.incident.incident_id, item.incident.incident_type, item.incident.zone, item.incident.notes])
            .join(' ')
            .toLowerCase()
            .includes(text)),
    )
    .sort(compareCases);
}

export interface TravelAverage {
  seconds: number;
  journeys: number;
}

/**
 * Mean simulated time from the start of the trip to arrival, measured from the recorded events. This is the
 * "Travel" figure of the Reports page, so both pages give one time for one trip. A journey that was cancelled or is
 * still under way has no arrival and does not count.
 */
export function averageTravel(execution?: ExecutionSnapshot | null): TravelAverage | null {
  const started = new Map<string, number>();
  const times: number[] = [];
  for (const event of execution?.events ?? []) {
    const journey = event.decision_id + '/' + event.resource_id;
    if (event.phase === 'travelling') started.set(journey, Date.parse(event.time));
    const from = started.get(journey);
    if (event.phase === 'arrived' && from !== undefined) {
      times.push((Date.parse(event.time) - from) / 1000);
      started.delete(journey);
    }
  }
  if (!times.length) return null;
  return { seconds: times.reduce((sum, value) => sum + value, 0) / times.length, journeys: times.length };
}
