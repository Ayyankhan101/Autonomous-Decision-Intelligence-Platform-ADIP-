import type {
  Access,
  AnalyticsResponse,
  ChainResponse,
  CopyTestResponse,
  HealthResponse,
  HistoryDetail,
  HistoryFilters,
  HistoryListResponse,
  PolicyChecksResponse,
} from '../types/history';
import { fetchJson } from './api';

/** Leaves out empty filters, so that a link and a request never carry `zone=undefined`. */
export function historyQuery(filters: HistoryFilters, page: { limit?: number; offset?: number } = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, ...page })) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text && `?${text}`;
}

const id = encodeURIComponent;

export const historyApi = {
  list: (filters: HistoryFilters = {}, page: { limit?: number; offset?: number } = {}, signal?: AbortSignal) =>
    fetchJson<HistoryListResponse>(`/api/history/decisions${historyQuery(filters, page)}`, { signal }),
  detail: (uid: string, signal?: AbortSignal) => fetchJson<HistoryDetail>(`/api/history/decisions/${id(uid)}`, { signal }),
  analytics: (filters: HistoryFilters = {}, signal?: AbortSignal) =>
    fetchJson<AnalyticsResponse>(`/api/analytics${historyQuery(filters)}`, { signal }),
  /** The policy checks of the newest decision of a case in the current run. */
  checks: (incidentId: string, signal?: AbortSignal) =>
    fetchJson<PolicyChecksResponse>(`/api/incidents/${id(incidentId)}/checks`, { signal }),
  /** Recalculates every hash on the server, then returns one page of records with their result. */
  chain: (page: { limit?: number; offset?: number; q?: string } = {}, signal?: AbortSignal) =>
    fetchJson<ChainResponse>(`/api/audit/chain${historyQuery({ q: page.q }, { limit: page.limit, offset: page.offset })}`, { signal }),
  /** Changes one record in a copy in memory and checks the copy. Nothing is stored. */
  testCopy: (position?: number) =>
    fetchJson<CopyTestResponse>('/api/audit/verify-copy', { method: 'POST', body: JSON.stringify({ position: position ?? null }) }),
  health: (signal?: AbortSignal) => fetchJson<HealthResponse>('/api/health', { signal }),
};

export const accessApi = {
  me: (signal?: AbortSignal) => fetchJson<Access>('/api/auth/me', { signal }),
  login: (username: string, password: string) =>
    fetchJson<Access>('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  logout: () => fetchJson<Access>('/api/auth/logout', { method: 'POST' }),
};
