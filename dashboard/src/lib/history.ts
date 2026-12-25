import { INCIDENT_TYPE_LABEL } from '../components/ops/opsData';
import type { DecisionRecord, IncidentType, Priority, Zone } from '../types/api';
import type {
  CaseState,
  HistoryFilters,
  HistoryListResponse,
  HistoryRow,
  Origin,
  PolicyResult,
} from '../types/history';
import { OVERRIDE_LABEL } from './historyText';

/** Said once on each page: the history file is a copy for reading, and the audit chain is the proof. */
export const COPY_NOTE = 'This history is a convenience copy. Only the audit chain in Trust & Audit can show that a record was changed.';

export const PAGE_SIZE = 50;
/** The most that the API gives in one answer. */
export const EXPORT_PAGE = 500;
/** An export that is larger says so, instead of freezing the browser. */
export const EXPORT_CAP = 20_000;

export type StatusTone = 'green' | 'amber' | 'red' | 'blue' | 'grey';

export const PRIORITY_WORD: Record<Priority, string> = { CRITICAL: 'Critical', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low' };

/** The words for a case's source. `demo` is a run with simulated feeds, where a person can also type a report. */
export const ORIGIN_LABEL: Record<Origin, string> = {
  demo: 'Demo run',
  live_feed: 'Live feed',
  entered: 'Entered by a person',
};

export const CASE_STATE_LABEL: Record<CaseState, string> = { open: 'Open', closed: 'Closed', unfinished: 'Not finished' };

/** Colour is never alone: every policy result also has its words, and an icon in the page. */
export const POLICY_TONE: Record<PolicyResult, StatusTone> = {
  allowed: 'green',
  held: 'amber',
  escalated: 'red',
  rejected: 'grey',
};

const FINAL_LABEL: Record<PolicyResult, string> = {
  allowed: 'Allowed by policy',
  held: 'Held for a person',
  escalated: 'No unit was free',
  rejected: 'Report not used',
};

// ---------- filters ----------
export interface ListFilters {
  q: string;
  from: string;
  to: string;
  type: IncidentType | '';
  zone: Zone | '';
  policy: PolicyResult | '';
  human: 'yes' | 'no' | '';
  status: CaseState | '';
  origin: Origin | '';
  /** On by default: a replay reuses the incident ids of the run before it. */
  thisRun: boolean;
}

export const NO_LIST_FILTERS: ListFilters = {
  q: '',
  from: '',
  to: '',
  type: '',
  zone: '',
  policy: '',
  human: '',
  status: '',
  origin: '',
  thisRun: true,
};

/** Leaves out every empty filter, so that the request and the link never carry an empty value. */
export function toHistoryFilters({ thisRun, q, ...rest }: ListFilters): HistoryFilters {
  const filters: HistoryFilters = {};
  const text = q.trim();
  if (text) filters.q = text;
  for (const [key, value] of Object.entries(rest)) if (value) (filters as Record<string, string>)[key] = value;
  if (thisRun) filters.run = 'current';
  return filters;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Why the filters cannot be sent, or null. A bad range would only give an empty list that looks like "no match". */
export function dateProblem({ from, to }: Pick<ListFilters, 'from' | 'to'>): string | null {
  if ((from && !DAY.test(from)) || (to && !DAY.test(to))) return 'Write each date as year, month and day.';
  if (from && to && from > to) return 'The From date is after the To date. No record can match.';
  return null;
}

/** A filter other than "This run only" leaves out records, so a count of whole cases can then be short. */
export const narrowed = ({ thisRun: _thisRun, ...rest }: ListFilters) => Object.values(rest).some((value) => value.trim());

export type EmptyKind = 'nothing' | 'nothing_in_run' | 'no_match';
/** "This run only" is on by default, so an empty list does not prove that there are no records at all. */
export function emptyKind(filters: ListFilters): EmptyKind {
  if (narrowed(filters)) return 'no_match';
  return filters.thisRun ? 'nothing_in_run' : 'nothing';
}

export const EMPTY_TEXT: Record<EmptyKind, { title: string; body: string }> = {
  nothing: { title: 'No decisions yet', body: 'A decision appears here once a report has been assessed.' },
  nothing_in_run: {
    title: 'No decisions in this run yet',
    body: 'Records of earlier runs are shown when "This run only" is off.',
  },
  no_match: { title: 'No record matches these filters', body: 'Clear a filter to see more.' },
};

// ---------- paging ----------
export function pageText(total: number, offset: number, shown: number): string {
  if (total === 0 || shown === 0) return 'No records';
  return `${offset + 1} to ${offset + shown} of ${total}`;
}

/** The first record of the last page, when the list became shorter than the reader's place. */
export function clampOffset(total: number, offset: number, limit = PAGE_SIZE): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(offset, Math.floor((total - 1) / limit) * limit));
}

// ---------- export ----------
export const EXPORT_COLUMNS: (keyof HistoryRow)[] = [
  'decision_id',
  'uid',
  'run',
  'current_run',
  'incident_id',
  'recorded_at',
  'decided_at',
  'origin',
  'laya_mode',
  'incident_type',
  'zone',
  'state',
  'priority',
  'policy_result',
  'laya_status',
  'laya_priority',
  'laya_needs_human',
  'override_type',
  'override_by',
  'override_reason',
  'unit_ids',
  'supersedes',
  'latest',
  'case_state',
  'closed_how',
];

/**
 * One quoted cell. A text that starts with `=`, `+`, `-`, `@`, a tab or a carriage return would run as a
 * formula in a spreadsheet, so it gets a quote in front.
 */
export function csvCell(value: string | number | boolean | null | undefined): string {
  const text = value == null ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

const cellOf = (row: HistoryRow, column: keyof HistoryRow) => {
  const value = row[column];
  return Array.isArray(value) ? value.join('; ') : value;
};

export function toCsv(rows: HistoryRow[]): string {
  const header = EXPORT_COLUMNS.map((name) => csvCell(name)).join(',');
  const lines = rows.map((row) => EXPORT_COLUMNS.map((column) => csvCell(cellOf(row, column))).join(','));
  return [header, ...lines].join('\r\n') + '\r\n';
}

/** A byte order mark tells a spreadsheet that the file is UTF-8, so Urdu and Pashto text is not garbled. */
export const withBom = (text: string) => '\uFEFF' + text;

export const toJson = (rows: HistoryRow[]) => JSON.stringify(rows, null, 2) + '\n';

/**
 * Pages through the API until every row that matches is read. New decisions push older rows to the next
 * page while this runs, so a row can come twice: the first copy stays. An empty page ends the loop even
 * when the total says otherwise.
 */
export async function fetchAllRows(
  page: (offset: number, limit: number) => Promise<HistoryListResponse>,
  { limit = EXPORT_PAGE, cap = EXPORT_CAP }: { limit?: number; cap?: number } = {},
): Promise<{ rows: HistoryRow[]; total: number; truncated: boolean }> {
  const seen = new Map<string, HistoryRow>();
  let offset = 0;
  let total = 0;
  for (;;) {
    const answer = await page(offset, limit);
    total = answer.total;
    for (const row of answer.rows) if (!seen.has(row.uid)) seen.set(row.uid, row);
    offset += answer.rows.length;
    if (answer.rows.length === 0 || offset >= total || seen.size >= cap) break;
  }
  const rows = [...seen.values()].slice(0, cap);
  // Rows that arrived after the export began are not part of it, so a total that grew is not a cut.
  return { rows, total, truncated: offset < total || seen.size > cap };
}

// ---------- the words of one row ----------
/** What Laya itself proposed. The record of a failed answer shows no advice, whatever else it holds. */
export function adviceText(row: Pick<HistoryRow, 'laya_status' | 'laya_priority' | 'laya_needs_human'>): { text: string; note: string | null } {
  if (row.laya_status === 'ok' && row.laya_priority) {
    const ask = row.laya_needs_human == null ? '' : row.laya_needs_human ? ', asks for a person' : ', does not ask for a person';
    return { text: PRIORITY_WORD[row.laya_priority] + ask, note: null };
  }
  const failed = row.laya_status && row.laya_status !== 'ok';
  return { text: 'No advice', note: failed ? `Laya status: ${row.laya_status!.replaceAll('_', ' ')}` : null };
}

/**
 * What this record ended as. A signed person decides over policy, but the policy result stays its own
 * column. `replaced` is true when a later record of the same case exists.
 */
export function finalDecision(row: Pick<HistoryRow, 'policy_result' | 'override_type' | 'latest'>): {
  text: string;
  tone: StatusTone;
  replaced: boolean;
} {
  const replaced = !row.latest;
  if (row.override_type) return { text: OVERRIDE_LABEL[row.override_type], tone: 'blue', replaced };
  return { text: FINAL_LABEL[row.policy_result], tone: POLICY_TONE[row.policy_result], replaced };
}

/**
 * The priority that somebody decided, or null. Policy stores Low as a filler when a report is refused and when the
 * severity model failed. Another priority is never a filler. A row does not hold the state of the severity model, so
 * a page that has the decision gives it too; without it, a Low after any model failure counts as a filler.
 */
export function priorityOf(
  row: Pick<HistoryRow, 'policy_result' | 'override_type' | 'priority' | 'state'>,
  decision?: DecisionRecord,
): Priority | null {
  if (row.override_type === 'CHANGE_PRIORITY' || row.priority !== 'LOW') return row.priority;
  if (row.policy_result === 'rejected') return null;
  const severity = decision?.signals?.severity?.status;
  const filler = severity ? severity !== 'ok' : row.state === 'MODEL_DEGRADED' && row.policy_result === 'held';
  return filler ? null : row.priority;
}

export const signedBy = (row: Pick<HistoryRow, 'override_by'>) => row.override_by ?? 'None';

export const unitsText = (row: Pick<HistoryRow, 'unit_ids'>) =>
  row.unit_ids.length ? row.unit_ids.map((id) => id.toUpperCase()).join(', ') : 'No unit';

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The backend leaves the type and zone empty when a report could not be read. */
export function rowTitle(row: Pick<HistoryRow, 'incident_type' | 'zone' | 'policy_result'>): string {
  if (!row.incident_type && !row.zone && row.policy_result === 'rejected') return 'Unreadable report';
  const type = row.incident_type ? INCIDENT_TYPE_LABEL[row.incident_type] : 'Type not known';
  return row.zone ? `${type}, ${capital(row.zone)}` : type;
}

/** The record to open for `?case=`. A replay repeats ids, so only the current run counts. */
export function newestOfCase(rows: readonly HistoryRow[], incidentId: string): HistoryRow | null {
  const own = rows.filter((row) => row.incident_id === incidentId && row.current_run);
  const marked = own.filter((row) => row.latest);
  const time = (row: HistoryRow) => Date.parse(row.recorded_at) || 0;
  const newest = (list: HistoryRow[]) => list.reduce<HistoryRow | null>((best, row) => (!best || time(row) > time(best) ? row : best), null);
  return newest(marked) ?? newest(own);
}
