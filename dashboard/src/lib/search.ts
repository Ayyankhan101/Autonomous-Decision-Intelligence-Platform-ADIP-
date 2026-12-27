import { INCIDENT_TYPE_LABEL, RESOURCE_TYPE_LABEL } from '../components/ops/opsData';
import type { Resource } from '../types/api';
import type { ChainRow, HistoryRow } from '../types/history';
import { CASE_STATUS_LABEL, compareCases, type Case } from './cases';
import { unitName } from './explain';
import { POLICY_RESULT_LABEL } from './historyText';
import { isUnreadable } from './reports';
import { words } from './story';
import { isDeployed } from './unitAssignment';
import { PAGES, paramUrl, tabUrl, type DashboardTab, type PageParam } from './views';

/** Where a result or a notification leads. Live incidents and units need the state of the app, pages only an address. */
export type Destination =
  | { kind: 'incident'; id: string }
  | { kind: 'unit'; id: string }
  | { kind: 'page'; tab: DashboardTab; params?: Partial<Record<PageParam, string>> };

/** The address of a page, with only the sections that the link names. */
export const pageUrl = (href: string, tab: DashboardTab, params: Partial<Record<PageParam, string>> = {}): string =>
  paramUrl(new URL(tabUrl(href, tab), href).href, params);

export type GroupId = 'pages' | 'incidents' | 'units' | 'decisions' | 'audit';

export interface Result {
  id: string;
  title: string;
  detail: string;
  to: Destination;
}

/** What a request to the backend has given so far. */
export type Remote<T> =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'done'; rows: T[]; total: number };

export interface Group {
  id: GroupId;
  label: string;
  /** Every match, also those that are not listed. */
  total: number;
  results: Result[];
  status: 'done' | 'loading' | 'error';
  message: string | null;
}

/** The backend is asked from this many characters on. */
export const MIN_REMOTE = 2;
/** The most results that a group lists. */
export const LIMIT = 6;

/** Every word of the term must be in the fields, in any order. */
export function matchesTerm(fields: readonly (string | null | undefined)[], term: string): boolean {
  const wanted = term.toLowerCase().split(/\s+/).filter(Boolean);
  const text = fields.filter(Boolean).join(' ').toLowerCase();
  return wanted.every((word) => text.includes(word));
}

const cap = (text: string) => text[0].toUpperCase() + text.slice(1);

interface Entry extends Result {
  extra?: string;
}
const page = (tab: DashboardTab): Entry => ({
  id: 'page:' + tab,
  title: PAGES[tab].name,
  detail: PAGES[tab].hint,
  extra: PAGES[tab].question,
  to: { kind: 'page', tab },
});
const section = (id: string, title: string, detail: string, tab: DashboardTab, params?: Partial<Record<PageParam, string>>): Entry => ({
  id: 'page:' + id,
  title,
  detail,
  to: { kind: 'page', tab, params },
});
const PAGE_LIST = (Object.keys(PAGES) as DashboardTab[]).map(page);
const SECTIONS: Entry[] = [
  section('history-reports', 'Reports', 'Decision History: counts, times and charts', 'history', { tab: 'reports' }),
  section('audit-trace', 'Decision trace', 'Trust & Audit', 'audit', { tab: 'trace' }),
  section('audit-checks', 'Policy checks', 'Trust & Audit', 'audit', { tab: 'checks' }),
  section('audit-fairness', 'Fairness', 'Trust & Audit', 'audit', { tab: 'fairness' }),
  section('audit-chain', 'Audit chain', 'Trust & Audit', 'audit', { tab: 'chain' }),
  section('settings-health', 'System Diagnostics', 'Settings', 'settings'),
  section('settings-roles', 'Roles', 'Settings', 'settings'),
];

/** All pages for an empty term. With a term, the sections of the pages are searched too. */
export function searchPages(term: string): Result[] {
  const list = term.trim() ? [...PAGE_LIST, ...SECTIONS] : PAGE_LIST;
  return list
    .filter((entry) => matchesTerm([entry.title, entry.detail, entry.extra], term))
    .map(({ id, title, detail, to }) => ({ id, title, detail, to }));
}

export function searchIncidents(cases: readonly Case[], term: string, limit = LIMIT) {
  const found = cases
    .filter(({ incident, status, priority }) =>
      matchesTerm(
        // The type and zone of an unreadable report are filled in by the backend. They are never searched or shown.
        isUnreadable(incident)
          ? [incident.incident_id, 'unreadable report', CASE_STATUS_LABEL[status]]
          : [
              incident.incident_id,
              INCIDENT_TYPE_LABEL[incident.incident_type],
              words(incident.incident_type),
              incident.zone,
              CASE_STATUS_LABEL[status],
              priority,
              incident.notes,
            ],
        term,
      ),
    )
    .sort(compareCases);
  return {
    total: found.length,
    results: found.slice(0, limit).map(
      ({ incident, status }): Result => ({
        id: 'incident:' + incident.incident_id,
        title: isUnreadable(incident) ? 'Unreadable report' : `${INCIDENT_TYPE_LABEL[incident.incident_type]}, ${cap(incident.zone)}`,
        detail: `${incident.incident_id} · ${CASE_STATUS_LABEL[status]}`,
        to: { kind: 'incident', id: incident.incident_id },
      }),
    ),
  };
}

export function searchUnits(resources: readonly Resource[], term: string, limit = LIMIT) {
  const found = resources.filter((unit) =>
    matchesTerm([unit.resource_id, RESOURCE_TYPE_LABEL[unit.type], unit.zone, unit.status, unit.assigned_incident_id], term),
  );
  return {
    total: found.length,
    results: found.slice(0, limit).map(
      (unit): Result => ({
        id: 'unit:' + unit.resource_id,
        title: unitName(unit.resource_id, unit.type),
        detail: `${cap(unit.zone)} zone, ${unit.status}${isDeployed(unit) && unit.assigned_incident_id ? ', ' + unit.assigned_incident_id : ''}`,
        // The pool is the truth: a unit that it holds for an incident leads to that incident.
        to: isDeployed(unit) && unit.assigned_incident_id ? { kind: 'incident', id: unit.assigned_incident_id } : { kind: 'unit', id: unit.resource_id },
      }),
    ),
  };
}

export const decisionResults = (rows: readonly HistoryRow[]): Result[] =>
  rows.map((row) => ({
    id: 'decision:' + row.uid,
    title: row.decision_id,
    detail: `${row.incident_id} · ${POLICY_RESULT_LABEL[row.policy_result]}${row.current_run ? '' : ' · earlier run'}`,
    to: { kind: 'page', tab: 'history', params: { record: row.uid } },
  }));

export const auditResults = (rows: readonly ChainRow[]): Result[] =>
  rows.map(({ entry, entry_id, position }) => ({
    id: 'audit:' + position,
    title: entry_id ?? `Record at position ${position}`,
    detail: entry ? `${words(entry.action)}${entry.decision_id ? ' · ' + entry.decision_id : ''}` : 'Cannot be read',
    to: { kind: 'page', tab: 'audit', params: { tab: 'chain' } },
  }));

const settled = (id: GroupId, label: string, total: number, results: Result[]): Group => ({ id, label, total, results, status: 'done', message: null });

function remoteGroup<T>(id: GroupId, label: string, remote: Remote<T>, toResults: (rows: T[]) => Result[]): Group | null {
  switch (remote.state) {
    case 'idle':
      return null;
    case 'loading':
      return { id, label, total: 0, results: [], status: 'loading', message: null };
    case 'error':
      return { id, label, total: 0, results: [], status: 'error', message: remote.message };
    case 'done': {
      const results = toResults(remote.rows.slice(0, LIMIT));
      return results.length ? settled(id, label, remote.total, results) : null;
    }
  }
}

interface GroupInput {
  term: string;
  cases: readonly Case[];
  resources: readonly Resource[];
  decisions: Remote<HistoryRow>;
  audit: Remote<ChainRow>;
}

/** Groups in a fixed order. A group without a match is left out, unless the backend has not answered or refused. */
export function buildGroups({ term, cases, resources, decisions, audit }: GroupInput): Group[] {
  const groups: Group[] = [];
  const pages = searchPages(term);
  if (pages.length) groups.push(settled('pages', 'Pages', pages.length, pages));
  if (term.trim()) {
    const incidents = searchIncidents(cases, term);
    if (incidents.total) groups.push(settled('incidents', 'Incidents', incidents.total, incidents.results));
    const units = searchUnits(resources, term);
    if (units.total) groups.push(settled('units', 'Units', units.total, units.results));
  }
  for (const group of [
    remoteGroup('decisions', 'Decisions', decisions, decisionResults),
    remoteGroup('audit', 'Audit records', audit, auditResults),
  ]) {
    if (group) groups.push(group);
  }
  return groups;
}

export const flatten = (groups: readonly Group[]): Result[] => groups.flatMap((group) => group.results);

export const groupHeading = ({ label, total, results }: Group): string =>
  results.length < total ? `${label}, ${results.length} of ${total}` : `${label}, ${total}`;

/** "No match" is only true when every group has answered, and none of them with a refusal. */
export const noMatch = (groups: readonly Group[], term: string): boolean =>
  term.trim() !== '' && groups.every((group) => group.status === 'done') && flatten(groups).length === 0;

/** The result after the arrow key. The ends stop it. A result that is gone counts as the first. */
export function stepActive(flat: readonly Result[], activeId: string | null, delta: 1 | -1): string | null {
  if (!flat.length) return null;
  const at = Math.max(0, flat.findIndex((result) => result.id === activeId));
  return flat[Math.min(flat.length - 1, Math.max(0, at + delta))].id;
}

export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  isComposing?: boolean;
}

/**
 * Ctrl+K or Cmd+K. A key that something else has handled stays with it. On a Mac, Ctrl+K in a text
 * field deletes to the end of the line, so only Cmd+K counts there.
 */
export function isSearchShortcut(event: KeyLike, { mac, inField }: { mac: boolean; inField: boolean }): boolean {
  if (event.defaultPrevented || event.isComposing || event.shiftKey || event.altKey) return false;
  if (event.key.toLowerCase() !== 'k' || event.ctrlKey === event.metaKey) return false;
  return !(mac && inField && event.ctrlKey);
}

export const shortcutLabel = (mac: boolean): string => (mac ? '⌘K' : 'Ctrl K');
