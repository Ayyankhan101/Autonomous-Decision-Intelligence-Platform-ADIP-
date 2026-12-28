import type {
  AuditVerifyResponse,
  DashboardResponse,
  ImpactPreviewResponse,
  IncidentDetail,
  IncidentType,
  InjectionMode,
  LayaModeResponse,
  LayaRunMode,
  VisionModeResponse,
  VisionRunMode,
  OverrideContextCode,
  OverrideApplyResponse,
  OverrideType,
  PolicyPosition,
  PolicyPositionResponse,
  Priority,
  ResolveIncidentRequest,
  ResolveIncidentResponse,
  SimulationActionResponse,
  SybilFloodResponse,
  UploadResponse,
  VisionAttachResponse,
  Zone,
  FeedsResponse,
} from '../types/api';
import { formatApiDetail } from '../lib/apiError';

export interface RoutePreview {
  incident_id: string;
  resource_id: string;
  status: 'ok' | 'unavailable';
  reason: string | null;
  geometry: { type: 'LineString'; coordinates: [number, number][] } | null;
  distance_m: number | null;
  duration_s: number | null;
  alternatives_considered: number;
  position_source: 'simulation' | 'station_and_report';
  provider: 'OSRM';
}

const API_BASE = '/api';

/** HTTP 429 from the API guard: the server is up, we are just polling too fast. */
export class ThrottledError extends Error {
  readonly retryAfterMs: number;
  constructor(retryAfterMs: number) {
    super(`rate limited, retrying in ${Math.ceil(retryAfterMs / 1000)}s`);
    this.name = 'ThrottledError';
    this.retryAfterMs = retryAfterMs;
  }
}

/** Fired when the backend says that nobody is signed in. The shell then shows the sign-in page. */
export const SIGN_IN_EVENT = 'jevcity:sign-in';

/**
 * A request with a time limit, which counts until the whole answer is here. `AbortSignal.any` and `AbortSignal.timeout`
 * would be shorter, but a phone with Safari before 17.4 or Chrome before 116 lacks one of them, and the app did not open.
 */
export async function fetchJson<T>(url: string, options?: RequestInit, limitMs = 10_000): Promise<T> {
  const request = new AbortController();
  const stop = () => request.abort();
  let late = false;
  const limit = setTimeout(() => {
    late = true;
    stop();
  }, limitMs);
  if (options?.signal?.aborted) stop();
  options?.signal?.addEventListener('abort', stop);
  try {
    return await answer<T>(url, { ...options, signal: request.signal });
  } catch (failure) {
    throw late ? new DOMException('The request took too long.', 'TimeoutError') : failure;
  } finally {
    clearTimeout(limit);
    options?.signal?.removeEventListener('abort', stop);
  }
}

async function answer<T>(url: string, options: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });
  if (res.status === 429) {
    const secs = Number(res.headers.get('Retry-After'));
    throw new ThrottledError((Number.isFinite(secs) && secs > 0 ? secs : 5) * 1000);
  }
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const err = await res.json();
      detail = formatApiDetail(err.detail, JSON.stringify(err));
    } catch {
      // ignore json parse error
    }
    // A wrong password is an answer to the form, not a session that ended. The question who is signed in is the
    // check itself: its 401 (a server that only takes a token) must not start that check again.
    if (res.status === 401 && url !== `${API_BASE}/auth/login` && url !== `${API_BASE}/auth/me`) globalThis.window?.dispatchEvent(new Event(SIGN_IN_EVENT));
    if (res.status >= 500) {
      throw new Error(`[${res.status}] server error: ${detail}`);
    }
    if (res.status === 404) {
      throw new Error(`[404] not found: ${detail}`);
    }
    throw new Error(`[${res.status}] ${detail}`);
  }
  return res.json();
}

export const api = {
  // --- Reads: the dashboard polls ONE bundle; the per-resource GET routes stay
  // server-side (frozen API surface) but have no client wrapper ---
  getDashboard: (auditLimit = 100): Promise<DashboardResponse> =>
    fetchJson<DashboardResponse>(`${API_BASE}/dashboard?audit_limit=${auditLimit}&include_execution=true`),

  /** The reports and check results of one case. Load it when the case changes, not on every poll. */
  getIncident: (incidentId: string) => fetchJson<IncidentDetail>(`${API_BASE}/incidents/${encodeURIComponent(incidentId)}`),

  getIncidentRoute: (incidentId: string, resourceId: string, signal: AbortSignal) =>
    fetchJson<RoutePreview>(`${API_BASE}/incidents/${encodeURIComponent(incidentId)}/routes/${encodeURIComponent(resourceId)}`, { signal }),

  // --- Live feeds (workstream B3) ---
  getFeeds: () => fetchJson<FeedsResponse>(`${API_BASE}/feeds`),

  // --- Vision evidence ---
  uploadImage: (imageB64: string, filename?: string): Promise<UploadResponse> =>
    fetchJson<UploadResponse>(`${API_BASE}/images`, {
      method: 'POST',
      body: JSON.stringify({ image_b64: imageB64, filename }),
    }),

  attachImage: (
    incidentId: string,
    imageId: string,
  ): Promise<VisionAttachResponse> =>
    fetchJson<VisionAttachResponse>(`${API_BASE}/incidents/${incidentId}/images`, {
      method: 'POST',
      body: JSON.stringify({ image_id: imageId }),
    }),

  // --- Simulation Controls ---
  startSimulation: (params?: {
    session_seed?: number;
    scenario_seed?: number;
    recording?: string | null;
    speed?: number;
  }): Promise<SimulationActionResponse> =>
    fetchJson<SimulationActionResponse>(`${API_BASE}/simulation/start`, {
      method: 'POST',
      body: JSON.stringify({
        session_seed: params?.session_seed ?? 42,
        scenario_seed: params?.scenario_seed ?? 7,
        recording: params?.recording ?? null,
        speed: params?.speed ?? 1.0,
      }),
    }, 30_000), // the public demo puts its open cases back before it answers, on a small server

  pauseSimulation: (): Promise<SimulationActionResponse> =>
    fetchJson<SimulationActionResponse>(`${API_BASE}/simulation/pause`, {
      method: 'POST',
    }),

  setExecutionSpeed: (speed:number) =>
    fetchJson<import('../types/api').ExecutionSnapshot>(`${API_BASE}/simulation/execution`, {
      method:'POST', body: JSON.stringify({speed}),
    }),

  /** `keepalive` lets the request finish while the page closes. */
  resumeSimulation: (keepalive = false): Promise<SimulationActionResponse> =>
    fetchJson<SimulationActionResponse>(`${API_BASE}/simulation/resume`, {
      method: 'POST',
      keepalive,
    }),

  resetSimulation: (session_seed = 42, scenario_seed = 7): Promise<SimulationActionResponse> =>
    fetchJson<SimulationActionResponse>(`${API_BASE}/simulation/reset`, {
      method: 'POST',
      body: JSON.stringify({ session_seed, scenario_seed }),
    }, 30_000),

  injectIncident: (params: {
    incident_type: IncidentType;
    zone: Zone;
    severity?: string;
    source_id?: string;
    notes?: string;
    multi_report?: boolean;
    lat?: number;
    lon?: number;
  }): Promise<SimulationActionResponse> =>
    fetchJson<SimulationActionResponse>(`${API_BASE}/simulation/incident`, {
      method: 'POST',
      body: JSON.stringify({
        incident_type: params.incident_type,
        zone: params.zone,
        severity: params.severity ?? 'moderate',
        source_id: params.source_id ?? 'sensor-dashboard-01',
        notes: params.notes || null,
        multi_report: params.multi_report ?? false,
        ...(params.lat != null && params.lon != null ? {lat:params.lat, lon:params.lon} : {}),
      }),
    }),

  injectBadData: (params: {
    mode: InjectionMode;
    target_incident_id?: string | null;
  }): Promise<SimulationActionResponse> =>
    fetchJson<SimulationActionResponse>(`${API_BASE}/simulation/bad-data`, {
      method: 'POST',
      body: JSON.stringify({
        mode: params.mode,
        target_incident_id: params.target_incident_id || null,
      }),
    }),

  injectSecondEmergency: (params?: {
    incident_type?: IncidentType;
    zone?: Zone;
  }): Promise<SimulationActionResponse> =>
    fetchJson<SimulationActionResponse>(`${API_BASE}/simulation/second-emergency`, {
      method: 'POST',
      body: JSON.stringify({
        incident_type: params?.incident_type ?? 'fire',
        zone: params?.zone ?? 'north',
      }),
    }),

  injectSybil: (params?: {
    incident_type?: IncidentType;
    zone?: Zone;
    reports?: number;
  }): Promise<SybilFloodResponse> =>
    fetchJson<SybilFloodResponse>(`${API_BASE}/simulation/sybil`, {
      method: 'POST',
      body: JSON.stringify({
        incident_type: params?.incident_type ?? 'accident',
        zone: params?.zone ?? 'east',
        ...(params?.reports !== undefined ? { reports: params.reports } : {}),
      }),
    }),

  // --- Overrides ---
  applyOverride: (params: {
    operator_id: string;
    decision_id: string;
    override_type: OverrideType;
    reason: string;
    new_priority?: Priority | null;
    cited_clause?: string | null;
    reason_code?: 'POLICY_CLAUSE' | 'POLICY_GAP' | 'EXTERNAL_CONTEXT' | null;
    impact_ack?: boolean;
    context_code?: OverrideContextCode | null;
    break_glass?: boolean;
  }): Promise<OverrideApplyResponse> =>
    fetchJson<OverrideApplyResponse>(`${API_BASE}/overrides`, {
      method: 'POST',
      body: JSON.stringify({
        operator_id: params.operator_id,
        decision_id: params.decision_id,
        override_type: params.override_type,
        reason: params.reason,
        new_priority: params.new_priority || null,
        cited_clause: params.cited_clause ?? null,
        reason_code: params.reason_code ?? null,
        impact_ack: params.impact_ack ?? false,
        context_code: params.context_code ?? null,
        break_glass: params.break_glass ?? false,
      }),
    }),

  impactPreview: (params: {
    decision_id: string;
    override_type: OverrideType;
    new_priority?: Priority | null;
  }): Promise<ImpactPreviewResponse> =>
    fetchJson<ImpactPreviewResponse>(`${API_BASE}/overrides/impact`, {
      method: 'POST',
      body: JSON.stringify({
        decision_id: params.decision_id,
        override_type: params.override_type,
        new_priority: params.new_priority || null,
      }),
    }),

  // --- Incident resolution (releases the incident's units) ---
  resolveIncident: (
    incidentId: string,
    body: ResolveIncidentRequest,
  ): Promise<ResolveIncidentResponse> =>
    fetchJson<ResolveIncidentResponse>(
      `${API_BASE}/incidents/${encodeURIComponent(incidentId)}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),

  // --- Policy Sandbox (enhancement 2) ---
  policyPosition: (
    position: PolicyPosition,
    reoptimiseActive = false,
  ): Promise<PolicyPositionResponse> =>
    fetchJson<PolicyPositionResponse>(`${API_BASE}/policy/position`, {
      method: 'POST',
      body: JSON.stringify({ position, reoptimise_active: reoptimiseActive }),
    }),

  // --- Demo-liveness pack ---
  auditVerify: (): Promise<AuditVerifyResponse> =>
    fetchJson<AuditVerifyResponse>(`${API_BASE}/audit/verify`),

  setLayaMode: (mode: LayaRunMode): Promise<LayaModeResponse> =>
    // The model on AWS may have to load first. The server gives up after 50 seconds.
    fetchJson<LayaModeResponse>(`${API_BASE}/simulation/laya-mode`, {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }, 60_000),

  setVisionMode: (mode: VisionRunMode): Promise<VisionModeResponse> =>
    fetchJson<VisionModeResponse>(`${API_BASE}/vision/mode`, {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),
};
