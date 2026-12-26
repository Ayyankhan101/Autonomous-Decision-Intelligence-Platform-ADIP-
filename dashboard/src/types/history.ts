/** Mirrors `jevcity/schemas/history.py` and `jevcity/schemas/access.py`. Durations are simulated seconds. */
import type {
  AuditEntry,
  DecisionRecord,
  DecisionState,
  IncidentRecord,
  IncidentReport,
  IncidentType,
  LayaStatus,
  OverrideType,
  Priority,
  ResourceType,
  ValidationResult,
  Zone,
} from './api';

export type PolicyResult = 'allowed' | 'held' | 'escalated' | 'rejected';
/** `unfinished`: the run was reset or stopped while the case was still open. */
export type CaseState = 'open' | 'closed' | 'unfinished';
export type ClosedHow = 'responded' | 'dismissed' | 'closed_by_person';
export type CheckResult = 'passed' | 'review' | 'failed' | 'not_applicable';
/** `demo`: a run with simulated feeds. In a run with live feeds a report comes from a feed or a person. */
export type Origin = 'demo' | 'live_feed' | 'entered';

export interface PolicyCheck {
  id: string;
  name: string;
  result: CheckResult;
  detail: string;
  rule_id: string | null;
}

export interface PolicyChecksResponse {
  incident_id: string;
  decision_id: string | null;
  checks: PolicyCheck[];
}

export interface TripEvent {
  sequence: number;
  time: string;
  resource_id: string;
  decision_id: string;
  phase: string;
  previous: string | null;
}

export interface HistoryRow {
  uid: string;
  run: string;
  current_run: boolean;
  decision_id: string;
  incident_id: string;
  /** Real time at which the row was stored. */
  recorded_at: string;
  /** Simulated time. For an override, when it was signed. */
  decided_at: string;
  origin: Origin;
  laya_mode: string;
  incident_type: IncidentType | null;
  zone: Zone | null;
  state: DecisionState;
  priority: Priority;
  /** What policy itself decided. An override does not change it. */
  policy_result: PolicyResult;
  laya_status: LayaStatus | null;
  laya_priority: Priority | null;
  laya_needs_human: boolean | null;
  override_type: OverrideType | null;
  override_by: string | null;
  override_reason: string | null;
  unit_ids: string[];
  /** The decision before this one, same case. */
  supersedes: string | null;
  /** True for the newest record of its case. */
  latest: boolean;
  case_state: CaseState;
  closed_how: ClosedHow | null;
}

export interface HistoryListResponse {
  rows: HistoryRow[];
  /** Rows that match the filters, before limit and offset. */
  total: number;
  limit: number;
  offset: number;
}

export interface HistoryDetail {
  row: HistoryRow;
  decision: DecisionRecord;
  incident: IncidentRecord | null;
  reports: IncidentReport[];
  validations: ValidationResult[];
  checks: PolicyCheck[];
  /** The decision that these checks belong to. An override runs none. */
  checks_decision_id: string | null;
  trip: TripEvent[];
  /** Every record of the same case, oldest first. */
  case_rows: HistoryRow[];
  closed_at: string | null;
  /** Audit entries that name a decision of this case, oldest first. */
  audit: AuditEntry[];
  /** False when the audit file is not the one that this run wrote to. */
  audit_available: boolean;
}

export interface Duration {
  key: string;
  n: number;
  mean_s: number | null;
  median_s: number | null;
  min_s: number | null;
  max_s: number | null;
}

export interface Count {
  key: string;
  n: number;
}

/** Counts only, no verdict: station places and speeds are simulated. Unreadable reports are left out. */
export interface ZoneFairness {
  zone: Zone;
  cases: number;
  held: number;
  /** Cases in which a unit arrived. */
  responses: number;
  mean_response_s: number | null;
  enough_data: boolean;
}

/** How often one policy check gave each result, over the newest policy decision of each case. */
export interface CheckCount extends Record<CheckResult, number> {
  id: string;
  name: string;
}

export interface AnalyticsResponse {
  generated_at: string;
  decisions: number;
  cases: number;
  runs: number;
  by_origin: Count[];
  first_recorded_at: string | null;
  last_recorded_at: string | null;
  /**
   * report_to_decision, decision_to_dispatch, travel, on_scene, report_to_close. Only cases with a
   * simulated trip. The simulation sets these times, so they say nothing about a real service.
   */
  parts: Duration[];
  travel_by_zone: Duration[];
  policy_results: Count[];
  human_actions: Count[];
  policy_checks: CheckCount[];
  cases_held: number;
  cases_changed_by_person: number;
  by_type: Count[];
  by_priority: Count[];
  by_zone: Count[];
  /** The key is the real UTC date. */
  per_day: Count[];
  units_now: { type: ResourceType; total: number; in_use: number; offline: number }[];
  fairness: ZoneFairness[];
  fairness_minimum: number;
}

export interface ChainRow {
  position: number;
  /** Null when the stored record can no longer be read. */
  entry: AuditEntry | null;
  /** Null when the damaged row has none that can be read. */
  entry_id: string | null;
  /** `after_break`: an earlier record is broken, so this one cannot be proven. Null for a role that may not verify. */
  result: 'ok' | 'broken' | 'after_break' | null;
}

export interface ChainResponse {
  /** Null for a role that may not verify: the server gives it no verdict, and it is not checked. */
  ok: boolean | null;
  entry_count: number;
  broken_at: number | null;
  /** The newest record that the history has seen is not in the audit file. The links alone cannot show that. */
  newest_seen_missing: boolean;
  /** Null when no check was made for this role. */
  checked_at: string | null;
  /** Newest first. */
  rows: ChainRow[];
  total: number;
}

export interface CopyTestResponse {
  changed_position: number;
  changed_entry_id: string;
  changed_field: string;
  original_value: string;
  changed_value: string;
  detected: boolean;
  broken_at: number | null;
  entry_count: number;
  real_chain_ok: boolean;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  checked_at: string;
  uptime_s: number;
  checks: { name: string; ok: boolean; detail: string }[];
}

export interface HistoryFilters {
  type?: IncidentType;
  zone?: Zone;
  policy?: PolicyResult;
  human?: 'yes' | 'no';
  status?: CaseState;
  origin?: Origin;
  run?: 'current';
  /** Real UTC dates, `YYYY-MM-DD`, both included. */
  from?: string;
  to?: string;
  q?: string;
}

export type Role = 'admin' | 'manager' | 'operator' | 'reviewer' | 'auditor';
export type Permission = 'report' | 'decide' | 'resolve' | 'policy' | 'simulate' | 'verify';

export interface Account {
  username: string;
  name: string;
  role: Role;
}

/** With `login_required` false the app is an open demo: no account, and every action is allowed. */
export interface Access {
  login_required: boolean;
  user: Account | null;
  permissions: Permission[];
  roles: { role: Role; name: string; permissions: Permission[] }[];
}
