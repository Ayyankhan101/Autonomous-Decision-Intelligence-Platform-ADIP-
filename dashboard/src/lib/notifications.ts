import { INCIDENT_TYPE_LABEL } from '../components/ops/opsData';
import type { AuditEntry, FeedsResponse, Resource, StatePayload } from '../types/api';
import { CASE_STATUS_LABEL, type Case } from './cases';
import { unitName } from './explain';
import { isUnreadable } from './reports';
import type { Destination } from './search';
import { words } from './story';

export type NoticeKind = 'critical' | 'review' | 'dispatch' | 'unit' | 'system' | 'audit';

export interface Notice {
  /** Stable while the thing it tells of stays the same, and different in another run. */
  id: string;
  kind: NoticeKind;
  title: string;
  body: string;
  /** Simulation time of the thing, or null when it has no time of its own. */
  at: string | null;
  to: Destination;
}

export interface NoticeInput {
  cases: readonly Case[];
  resources: readonly Resource[];
  auditEntries: readonly AuditEntry[];
  state: StatePayload | null;
  feeds: FeedsResponse | null;
  isConnected: boolean;
}

export const KIND_LABEL: Record<NoticeKind, string> = {
  critical: 'Critical priority',
  review: 'Review',
  dispatch: 'Dispatch',
  unit: 'Unit',
  system: 'System',
  audit: 'Audit record',
};

export const isUrgent = ({ kind }: Pick<Notice, 'kind'>) => kind === 'critical' || kind === 'review';

/** The most that the list holds. The count of unread items counts only these. */
export const MAX_NOTICES = 40;
const AUDIT_LIMIT = 8;
/** A condition that is true now and can come back. Its read mark is dropped when it ends. */
const NOW = 'now:';

const RANK: Record<NoticeKind, number> = { critical: 0, review: 1, unit: 2, system: 3, dispatch: 4, audit: 5 };
const cap = (text: string) => text[0].toUpperCase() + text.slice(1);
const settings: Destination = { kind: 'page', tab: 'settings' };
const chain: Destination = { kind: 'page', tab: 'audit', params: { tab: 'chain' } };

const caseName = ({ incident }: Case) =>
  isUnreadable(incident) ? 'Unreadable report' : `${INCIDENT_TYPE_LABEL[incident.incident_type]}, ${cap(incident.zone)}`;
/** Incident ids start again in every run. Decision ids never do, so the first one names the case. */
const caseKey = ({ incident, history }: Case) => `${incident.incident_id}@${history[0]?.decision_id ?? incident.first_seen_simulated}`;

const TRIP: Partial<Record<Case['status'], string>> = {
  assigned: 'assigned',
  travelling: 'on the way (simulated)',
  on_scene: 'on scene (simulated)',
};

/** One notice for a case at most. The status of the case decides which, never the state of a decision. */
function caseNotice(item: Case): Notice | null {
  const { incident, status, priority, units, decision, ruling } = item;
  if (status === 'closed') return null;
  const key = caseKey(item);
  const base = {
    title: `${caseName(item)} · ${incident.incident_id}`,
    at: decision?.decision_time_simulated ?? incident.latest_simulated,
    to: { kind: 'incident', id: incident.incident_id } as const,
  };
  const label = CASE_STATUS_LABEL[status];
  // A critical case that starts to need a person is news again, so the status is part of the id then.
  if (priority === 'CRITICAL') return { ...base, id: `critical:${key}${item.needsPerson ? ':' + status : ''}`, kind: 'critical', body: label };
  if (status === 'stuck') return { ...base, id: `unit:${key}:stuck`, kind: 'unit', body: label };
  if (item.needsPerson) return { ...base, id: `review:${key}:${status}`, kind: 'review', body: label };
  const trip = TRIP[status];
  if (trip && units.length) {
    const names = units.map((unit) => unitName(unit.resource_id, unit.type)).join(', ');
    return { ...base, id: `dispatch:${key}:${ruling?.decision_id ?? ''}`, kind: 'dispatch', body: `${names} ${trip}` };
  }
  return null;
}

const SIGNED: Record<string, (actor: string) => string> = {
  OVERRIDE_APPLIED: (actor) => `${actor} signed a decision`,
  INCIDENT_RESOLVED: (actor) => `${actor} closed an incident`,
  POLICY_POSITION_SWITCHED: (actor) => `${actor} changed the policy position`,
  LAYA_MODE_SWITCHED: (actor) => `${actor} changed the source of the AI advice`,
  VISION_MODE_SWITCHED: (actor) => `${actor} changed the source of the image reading`,
  REPORT_REJECTED: () => 'A new report could not be read',
  RECORDS_LOST: () => 'Audit records could not be written',
};

function systemNotices({ state, feeds, isConnected }: NoticeInput, session: number): Notice[] {
  const system = (id: string, title: string, body: string, to: Destination): Notice => ({ id: NOW + id, kind: 'system', title, body, at: null, to });
  // Everything else comes from the last answer, which says nothing about the backend as it is now.
  if (!isConnected) return [system('backend-offline', 'The backend cannot be reached', 'The figures shown are the last ones received.', settings)];
  const found: Notice[] = [];
  if (state?.audit_write_failed) {
    found.push(system(`${session}:audit-write-failed`, 'The audit log rejected a write', 'The trail may be incomplete.', chain));
  }
  const laya = state?.last_laya_status;
  if (laya && laya !== 'ok') found.push(system(`laya:${laya}`, 'Laya gave no usable answer', `Last status: ${words(laya)}.`, settings));
  // Beside a simulation the feeds are only information, and their cards say when a source does not answer.
  for (const feed of feeds?.mode === 'live' ? feeds.feeds : []) {
    if (feed.ok || feed.consecutive_failures < 1) continue;
    const polls = `Failed ${feed.consecutive_failures} ${feed.consecutive_failures === 1 ? 'poll' : 'polls'} in a row`;
    found.push(system(`feed:${feed.name}`, `${feed.name} feed failed its last polls`, `${polls}. A feed only adds context.`, settings));
  }
  return found;
}

/**
 * The audit records of this run, newest first. A replay uses the incident ids of the run before it again, so a record
 * belongs to this run only if it names a decision of this run (decision ids never repeat). A record without a decision,
 * such as a change of policy, belongs to this run if it is not older than the oldest record that names one.
 */
export function ofThisRun(entries: readonly AuditEntry[], cases: readonly Case[]): AuditEntry[] {
  const decisions = new Set(cases.flatMap((item) => item.history.map((record) => record.decision_id)));
  const oldest = entries.findLastIndex((entry) => entry.decision_id && decisions.has(entry.decision_id));
  return entries.slice(0, oldest + 1).filter((entry) => !entry.decision_id || decisions.has(entry.decision_id));
}

/** Everything is derived from what the app has already loaded. Nothing is kept, so nothing can be out of date. */
export function deriveNotifications(input: NoticeInput): Notice[] {
  const session = input.state?.execution?.session ?? 0;
  const units: Notice[] = input.resources
    .filter((unit) => unit.status === 'offline')
    .map((unit) => ({
      id: `${NOW}${session}:unit:${unit.resource_id}:offline`,
      kind: 'unit',
      title: `${unitName(unit.resource_id, unit.type)} is offline`,
      body: `${cap(unit.zone)} zone`,
      at: null,
      to: { kind: 'unit', id: unit.resource_id },
    }));
  const audit: Notice[] = ofThisRun(input.auditEntries, input.cases)
    // A record of a sandbox run did not happen to the live case. A simulated response that ends its case needs no one.
    .filter((entry) => entry.action in SIGNED && !entry.dry_run && !(entry.action === 'INCIDENT_RESOLVED' && entry.actor === 'system'))
    .slice(0, AUDIT_LIMIT)
    .map((entry) => ({
      id: `audit:${entry.entry_hash}`,
      kind: 'audit',
      title: SIGNED[entry.action](entry.actor),
      body: entry.incident_id ?? '',
      at: entry.timestamp,
      to: chain,
    }));
  const time = ({ at }: Notice) => (at === null ? Infinity : Date.parse(at));
  return [...input.cases.flatMap((item) => caseNotice(item) ?? []), ...units, ...systemNotices(input, session), ...audit]
    .sort((a, b) => RANK[a.kind] - RANK[b.kind] || Number(time(b) > time(a)) - Number(time(b) < time(a)) || a.id.localeCompare(b.id))
    .slice(0, MAX_NOTICES);
}

export const unreadCount = (notices: readonly Pick<Notice, 'id'>[], read: ReadonlySet<string>): number =>
  notices.filter((notice) => !read.has(notice.id)).length;

/**
 * After an outage or a failed write ends, its mark goes, so that the next one is new. `keep` names the marks that
 * cannot be judged yet, because what they depend on has not arrived (the feeds come a moment after the state).
 */
export function dropEnded(
  read: ReadonlySet<string>,
  notices: readonly Pick<Notice, 'id'>[],
  keep: (id: string) => boolean = () => false,
): ReadonlySet<string> {
  const current = new Set(notices.map((notice) => notice.id));
  const ended = [...read].filter((id) => id.startsWith(NOW) && !current.has(id) && !keep(id));
  if (!ended.length) return read;
  const next = new Set(read);
  for (const id of ended) next.delete(id);
  return next;
}

/**
 * What a screen reader hears. The first list is what is already known. Only a critical or review item
 * that is new and unread is announced, never a dispatch or an audit record.
 */
export function announcement(previous: ReadonlySet<string> | null, notices: readonly Notice[], read: ReadonlySet<string>) {
  const urgent = notices.filter((notice) => isUrgent(notice) && !read.has(notice.id));
  const ids = new Set(urgent.map((notice) => notice.id));
  const fresh = previous ? urgent.filter((notice) => !previous.has(notice.id)) : [];
  const text =
    fresh.length > 1 ? `${fresh.length} new items need attention.` : fresh.length ? `${KIND_LABEL[fresh[0].kind]}: ${fresh[0].title}.` : '';
  return { text, urgent: ids };
}

export const READ_KEY = 'jevcity.notifications.read';
/** The marks belong to a person, not to the browser: the next person to sign in here has read nothing. */
export const readKey = (user: string | null) => `${READ_KEY}:${user ?? 'open'}`;
const READ_LIMIT = 500;
export type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Reading `localStorage` throws when the browser blocks it. */
function browserStore(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadRead(store: Store | null = browserStore(), user: string | null = null): Set<string> {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(readKey(user)) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Signing out removes the marks of that person. They name incidents and records that this person read, and the browser is shared. */
export function clearRead(store: Pick<Storage, 'removeItem'> | null = browserStore(), user: string | null = null): void {
  try {
    store?.removeItem(readKey(user));
  } catch {
    // Nothing more can be done.
  }
}

export function saveRead(read: ReadonlySet<string>, store: Store | null = browserStore(), user: string | null = null): void {
  try {
    store?.setItem(readKey(user), JSON.stringify([...read].slice(-READ_LIMIT)));
  } catch {
    // The marks then last for this visit only.
  }
}
