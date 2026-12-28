/**
 * JevCity Command Center API types
 * Synchronized with schemas/*.json and Python Pydantic definitions.
 */

export type Zone = 'north' | 'south' | 'east' | 'west' | 'central';

export type IncidentType =
  | 'accident'
  | 'fire'
  | 'flood'
  | 'traffic_spike';

export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type DecisionState =
  | 'AUTO_APPROVED'
  | 'HOLD_FOR_HUMAN'
  | 'REJECTED_INPUT'
  | 'CONTENTION_ESCALATION'
  | 'OVERRIDE_ACTIVE'
  | 'MODEL_DEGRADED';

export type DecisionSource =
  | 'laya_proposed'
  | 'policy_finalized'
  | 'fallback_rule'
  | 'human_required';

export type LayaStatus =
  | 'ok'
  | 'error'
  | 'timeout'
  | 'invalid_response'
  | 'unavailable';

export type ResourceType =
  | 'ambulance'
  | 'fire_truck'
  | 'police_unit'
  | 'flood_response_unit'
  | 'traffic_management_unit';

export type ResourceStatus = 'available' | 'assigned' | 'busy' | 'offline';

export type IncidentLifecycle =
  | 'detected'
  | 'validated'
  | 'prioritized'
  | 'resource_assigned'
  | 'active'
  | 'resolved';

export type ValidationStatus = 'valid' | 'soft_flagged' | 'hard_rejected';

export type OverrideType =
  | 'CHANGE_PRIORITY'
  | 'ASSIGN_RESOURCES'
  | 'DISMISS_INCIDENT'
  | 'ESCALATE_TO_HUMAN'
  | 'MARK_DATA_UNTRUSTED'
  | 'OVERRIDE_AUTOMATION_HOLD';

export type InjectionMode =
  | 'missing_fields'
  | 'out_of_range'
  | 'conflicting_reports'
  | 'adversarial_notes';

export type PolicyPosition = 'RESPONSE_TIME' | 'EQUITY' | 'ECO';

export type LayaRunMode = 'mock' | 'cache' | 'live';

export interface AuditVerifyResponse {
  ok: boolean;
  entry_count: number;
  broken_at?: number | null;
}

export interface LayaModeResponse {
  previous_mode: LayaRunMode;
  mode: LayaRunMode;
}

export type VisionRunMode = 'mock' | 'cache' | 'live';

export interface VisionModeResponse {
  previous_mode: VisionRunMode;
  mode: VisionRunMode;
}

export interface NewIds {
  decisions: string[];
  incidents: string[];
  audit: string[];
}

export interface LatencyPoint {
  t: number;
  v: number;
}

export interface PolicyPositionResponse {
  previous_position: PolicyPosition;
  position: PolicyPosition;
  objective_weights: Record<string, number>;
  affected_decisions: string[];
  reoptimised: number;
}

export type ExecutionStage = 'assigned'|'dispatched'|'travelling'|'arrived'|'responding'|'resolved'|'returning'|'released'|'route_unavailable'|'cancelled'
export interface ExecutionUnit {
  resource_id:string
  category:ResourceType
  incident_id:string|null
  decision_id:string|null
  phase:ExecutionStage|ResourceStatus
  station:[number,number]
  position:[number,number]
  heading:number|null
  speed_mps:number
  destination:[number,number]|null
  route:[number,number][]
  progress:number|null
  remaining_m:number|null
  eta_s:number|null
  /** Simulated traffic on each part of the route: 0 free, 1 slow, 2 heavy. An older server sends none of these three. */
  traffic?:number[]
  /** For the whole route, not only for what is left of it. */
  duration_s?:number|null
  /** The ways that were not taken, until the unit arrives. */
  alternatives?:ExecutionWay[]
}
export interface ExecutionWay {
  route:[number,number][]
  traffic:number[]
  distance_m:number
  duration_s:number
}
export interface ExecutionSnapshot {
  session:number
  updated_at:string
  enabled:boolean
  speed:number
  speed_mps:number
  response_seconds: Record<IncidentType,number>
  units:ExecutionUnit[]
  events:{sequence:number;time:string;incident_id:string;decision_id:string;resource_id:string;phase:ExecutionStage}[]
}

export interface StatePayload {
  execution?:ExecutionSnapshot;
  simulated_time: string;
  running: boolean;
  session_seed: number;
  scenario_seed: number;
  incident_count: number;
  decision_count: number;
  open_incident_count: number;
  available_resources: Record<ResourceType, number>;
  laya_mode: string;
  last_laya_status?: string | null;
  /** Where the real Laya model runs. */
  laya_live_on?: 'aws' | 'this computer';
  vision_mode?: string;
  policy_position?: PolicyPosition;
  objective_weights?: Record<string, number>;
  audit_write_failed?: boolean;
  feed_mode?: 'mock' | 'live';
}

export type FeedMode = 'mock' | 'live';

export interface FeedStatus {
  name: string;
  ok: boolean;
  last_poll?: string | null;
  consecutive_failures: number;
  events_last_poll: number;
  total_events: number;
  detail?: string | null;
}

export interface WeatherSnapshot {
  temperature_c?: number | null;
  precipitation_mm?: number | null;
  wind_speed_kmh?: number | null;
  weather_code?: number | null;
  summary?: string | null;
  flood_risk: boolean;
}

export interface FeedAdvisory {
  source?: string | null;
  retrieved_at?: string | null;
  stale_at?: string | null;
  stale?: boolean;
  title: string;
  /** Always false: an advisory is context and never becomes an incident. */
  incident_inferred?: false;
  /** Source-stated coordinates or place (USGS, GDACS); null when the record carries none. */
  location?: { lat?: number | null; lon?: number | null; place?: string | null } | null;
  url?: string | null;
  published?: string | null;
}

export interface FeedsResponse {
  mode: FeedMode;
  running: boolean;
  feeds: FeedStatus[];
  weather?: WeatherSnapshot | null;
  air_quality?: { us_aqi: number; pm2_5: number; pm10: number; summary: string } | null;
  /** Modeled river discharge, one entry for each day. A forecast, not a flood report. */
  river?: { day: string; discharge_m3s: number }[];
  advisories: FeedAdvisory[];
}

export interface Resource {
  resource_id: string;
  type: ResourceType;
  zone: Zone;
  status: ResourceStatus;
  assigned_incident_id?: string | null;
  lat?: number | null;
  lon?: number | null;
  eco_score?: number | null;
  /** Always "simulation": no live dispatch or vehicle-location feed is connected. */
  availability_source?: 'simulation';
}

export interface IncidentRecord {
  incident_id: string;
  incident_type: IncidentType;
  zone: Zone;
  lifecycle: IncidentLifecycle;
  validation_status: ValidationStatus;
  first_seen_simulated: string;
  latest_simulated: string;
  source_ids: string[];
  report_count: number;
  assigned_resource_ids: string[];
  notes?: string | null;
  severity_hint?: 'minor' | 'moderate' | 'severe' | null;
  vision?: VisionAttachment | null;
  lat?: number | null;
  lon?: number | null;
}

export type VisionStatus = 'ok' | 'unavailable' | 'invalid_response';
export type SceneType =
  | 'accident'
  | 'fire'
  | 'flood'
  | 'traffic'
  | 'other'
  | 'unknown';
export type DamageSeverity = 'low' | 'medium' | 'high' | 'unknown';

export interface VisionFacts {
  image_sha256: string;
  scene: SceneType;
  objects: string[];
  damage_severity: DamageSeverity;
  injuries_visible: boolean | null;
  confidence: Record<string, number>;
  model_id: string;
  model_version: string;
  mode: 'mock' | 'cache' | 'live';
  latency_ms: number;
  status: VisionStatus;
  error_code?: string | null;
}

export interface ValidationFinding {
  severity: 'hard' | 'soft';
  code: string;
  message: string;
}

/** One accepted report, from `GET /api/incidents/{incident_id}`. Its text is untrusted. */
export interface IncidentReport {
  event_id: string;
  source_id: string;
  incident_type: IncidentType;
  simulated_time: string;
  location: { zone: Zone; lat: number; lon: number; road_segment_id: string };
  reported_attributes: {
    severity?: 'minor' | 'moderate' | 'severe' | null;
    vehicles_involved?: number | null;
    injuries_reported?: number | null;
    lanes_blocked?: number | null;
    notes?: string | null;
  };
}

export interface ValidationResult {
  event_id: string;
  validation_status: ValidationStatus;
  hard_errors: ValidationFinding[];
  soft_warnings: ValidationFinding[];
}

export interface IncidentDetail {
  incident: IncidentRecord;
  /** Accepted reports, oldest first. The models and Laya read the first one. */
  reports: IncidentReport[];
  /** One result for each received report, also the rejected ones. */
  validations: ValidationResult[];
}

export interface VisionAttachment {
  image_id: string;
  facts: VisionFacts;
  soft_findings: ValidationFinding[];
  latest_decision_id?: string | null;
}

export interface UploadResponse {
  image_id: string;
  mime: string;
  facts: VisionFacts;
}

export interface VisionAttachResponse {
  incident_id: string;
  vision: VisionAttachment;
}

export interface AnomalyOutput {
  data_quality_anomaly: boolean;
  data_quality_score: number;
  situational_anomaly: boolean;
  reasons: string[];
}

export interface SeveritySignal {
  status: string;
  prediction?: string | null;
  confidence?: number | null;
}

export interface TrafficSignal {
  status: string;
  predicted_congestion_delta?: number | null;
  confidence?: number | null;
}

export interface DataQualitySignal {
  data_quality_score: number;
  anomaly: boolean;
  reasons: string[];
}

export interface Signals {
  severity: SeveritySignal;
  traffic: TrafficSignal;
  data_quality: DataQualitySignal;
  situational_anomaly: boolean;
  anomaly?: AnomalyOutput | null;
}

export interface LayaBlock {
  status: LayaStatus;
  checkpoint: string;
  router_model: string;
  device: string;
  suggested_priority?: Priority | null;
  suggested_needs_human_review?: boolean | null;
  recommended_resource_type?: ResourceType | null;
  answer_confidence_priority?: number | null;
  distribution: Record<string, number>;
  state_hash: string;
  questions_hash: string;
  latency_ms: number;
  guardrail_applied: boolean;
  final_decision_source: DecisionSource;
}

export interface OverrideRecord {
  operator_id: string;
  override_type: OverrideType;
  reason: string;
  timestamp: string;
  previous_state: DecisionState;
  previous_priority: Priority;
  cited_clause?: string | null;
  reason_code?: OverrideReasonCode | null;
  impact_tier?: ImpactTier | null;
  context_code?: OverrideContextCode | null;
  break_glass?: boolean;
}

export interface OverrideApplyResponse {
  decision_id: string;
  override: OverrideRecord;
}

/** Body of `POST /api/incidents/{incident_id}/resolve`; the operator and the reason must be non-empty. */
export interface ResolveIncidentRequest {
  operator_id: string; // 1-120 chars
  reason: string; // 1-1000 chars
  /** The decision that the person saw. The server answers 409 when the case has a newer one. */
  decision_id?: string;
}

/** 200 reply of the resolve route: the incident and the units released back to `available`. */
export interface ResolveIncidentResponse {
  incident_id: string;
  lifecycle: 'resolved';
  released_resource_ids: string[];
}

export type OverrideReasonCode = 'POLICY_CLAUSE' | 'POLICY_GAP' | 'EXTERNAL_CONTEXT';

export type ImpactTier = 'LOW' | 'HIGH' | 'BREAK_GLASS';

export type OverrideContextCode =
  | 'SCENE_REPORT'
  | 'COMMAND_ORDER'
  | 'ROAD_CONDITION'
  | 'SENSOR_FAILURE'
  | 'EXTERNAL_AGENCY'
  | 'OTHER';

export interface ImpactPreviewResponse {
  decision_id: string;
  tier: ImpactTier;
  warning: string;
  requires_ack: boolean;
  requires_context_code: boolean;
  requires_break_glass: boolean;
  projected: Record<string, string | number | boolean>;
}

export interface LineageTerm {
  label: string;
  score: number;
  direction: 'positive' | 'negative' | 'neutral';
  source: string;
}

export interface LineageBlock {
  terms: LineageTerm[];
  clause_id?: string | null;
  expression: string;
}

export interface TrustBlock {
  source_scores: Record<string, number>;
  mean_veracity: number;
  flagged_sources: string[];
  availability?: Record<string, number>;
}

export interface SybilFloodResponse {
  ok: boolean;
  incident_id: string;
  fake_sources: string[];
  decision_ids: string[];
}

export interface UnitAssessment {
  resource_id: string;
  type: ResourceType;
  zone: Zone;
  status: ResourceStatus;
  selected: boolean;
  reason_code: string;
  reason: string;
  estimated_travel_s?: number | null;
}

export interface UnitReview {
  units: UnitAssessment[];
  unavailable_types: ResourceType[];
  ranking?: 'road_time' | 'zone_then_id' | 'eco_score' | null;
  position_source?: 'simulation' | 'station_and_report' | null;
  fallback_reason?: string | null;
  /** Set when Laya's recommended unit types did not suit the incident and the policy table's were used. */
  type_substitution?: string | null;
}

export interface DecisionRecord {
  decision_id: string;
  incident_id: string;
  state: DecisionState;
  priority: Priority;
  policy_id: string;
  policy_version: string;
  policy_position?: PolicyPosition;
  objective_weights?: Record<string, number>;
  trust?: TrustBlock | null;
  matched_rules: string[];
  signals: Signals;
  laya?: LayaBlock | null;
  overall_confidence?: number | null;
  laya_answer_confidence?: number | null;
  recommended_resources: ResourceType[];
  assigned_resource_ids: string[];
  available_resource_ids: string[];
  unit_review?: UnitReview | null;
  reasons: string[];
  decision_time_simulated: string;
  dry_run: boolean;
  override?: OverrideRecord | null;
  lineage?: LineageBlock | null;
}

export interface AuditLayaMetadata {
  laya_checkpoint?: string | null;
  laya_router_model?: string | null;
  laya_status?: LayaStatus | null;
  laya_state_hash?: string | null;
  laya_questions_hash?: string | null;
  laya_questions_version?: string | null;
  laya_suggested_priority?: Priority | null;
  laya_answer_confidence_priority?: number | null;
  laya_latency_ms?: number | null;
  laya_guardrail_applied?: boolean | null;
  laya_final_decision_source?: DecisionSource | null;
  laya_fallback_used?: boolean | null;
  laya_guardrail_modified?: boolean | null;
}

export interface AuditEntry {
  entry_id: string;
  timestamp: string;
  actor: string;
  action: string;
  reason: string;
  before_state?: string | null;
  after_state?: string | null;
  decision_id?: string | null;
  incident_id?: string | null;
  policy_version?: string | null;
  model_versions: Record<string, string>;
  dry_run: boolean;
  laya: AuditLayaMetadata;
  cited_clause?: string | null;
  reason_code?: OverrideReasonCode | null;
  impact_tier?: ImpactTier | null;
  context_code?: OverrideContextCode | null;
  break_glass?: boolean;
  previous_hash: string;
  entry_hash: string;
}

export interface SimulationActionResponse {
  ok: boolean;
  incident_id?: string | null;
  decision_ids: string[];
}

export interface DashboardResponse {
  execution?:ExecutionSnapshot;
  state: StatePayload;
  incidents: { incidents: IncidentRecord[] };
  decisions: { decisions: DecisionRecord[] };
  resources: { resources: Resource[] };
  audit: { entries: AuditEntry[] };
}
