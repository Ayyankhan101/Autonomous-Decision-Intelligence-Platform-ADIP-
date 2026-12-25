import { INCIDENT_TYPE_LABEL } from '../components/ops/opsData';
import type { IncidentReport } from '../types/api';
import type { HistoryDetail, HistoryRow } from '../types/history';
import { OVERRIDE_LABEL, POLICY_RESULT_LABEL, caseEnd } from './historyText';
import { isUnreadable } from './reports';
import { paramUrl, tabUrl } from './views';

/** A simulated time with its date and zone: runs are days apart, and a time of day alone would be unclear. */
export const stamp = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;

export type TimelineKind = 'report' | 'decision' | 'override' | 'trip' | 'close';

export interface TimelineItem {
  key: string;
  /** As the backend wrote it. */
  time: string;
  kind: TimelineKind;
  text: string;
  detail: string | null;
  /** The step is the record that is open. */
  here: boolean;
}

// A decision and a signature rank the same: at equal times the order of the backend says which came first.
const RANK: Record<TimelineKind, number> = { report: 0, decision: 1, override: 1, trip: 2, close: 3 };

/** What a unit does at each step of a simulated trip. */
const TRIP_PHASE: Record<string, string> = {
  assigned: 'was assigned',
  dispatched: 'was dispatched',
  travelling: 'is on its way',
  arrived: 'has arrived',
  responding: 'is working at the scene',
  resolved: 'finished the response',
  returning: 'is returning to its station',
  released: 'is free again',
  route_unavailable: 'has no road route',
  cancelled: 'had its trip stopped',
};

const time = (iso: string) => Date.parse(iso);

/**
 * A report that could not be read. The backend then sends either an incident with a filler type, zone and time, or
 * (for missing fields and values out of range) no incident and no report at all, only the refusals.
 */
export const unreadableCase = ({ incident, validations }: Pick<HistoryDetail, 'incident' | 'validations'>): boolean =>
  incident ? isUnreadable(incident) : validations.some((result) => result.hard_errors.length > 0);

/**
 * Every report, decision, signature, trip step and the close of one case, oldest first. All times are
 * simulated. Trip steps go on after the close, because a unit still drives back. A case that is open or was
 * left unfinished has no close.
 */
export function timelineOf(detail: HistoryDetail): TimelineItem[] {
  const { row, reports, case_rows, trip, closed_at } = detail;
  const rows = case_rows.length ? case_rows : [row];
  const items: (TimelineItem & { seq: number })[] = [];
  const add = (item: Omit<TimelineItem, 'here'> & { here?: boolean }, seq = 0) => items.push({ here: false, ...item, seq });

  if (unreadableCase(detail)) {
    // The backend fills the type, zone and time of such a case with fixed values, so the first decision gives the time.
    const first = rows.reduce((a, b) => (time(b.decided_at) < time(a.decided_at) ? b : a));
    add({ key: 'report', time: first.decided_at, kind: 'report', text: 'Unreadable report received', detail: 'Its type, place and time are not known.' });
  } else {
    for (const report of reports) {
      add({
        key: 'report:' + report.event_id,
        time: report.simulated_time,
        kind: 'report',
        text: `${INCIDENT_TYPE_LABEL[report.incident_type]} report from ${report.source_id}`,
        detail: null,
      });
    }
  }

  for (const item of rows) {
    const here = item.uid === row.uid;
    if (item.override_type) {
      add({
        key: 'row:' + item.uid,
        time: item.decided_at,
        kind: 'override',
        text: OVERRIDE_LABEL[item.override_type],
        detail: (item.override_by ? `Signed by ${item.override_by}. ` : '') + item.decision_id,
        here,
      });
    } else {
      add({
        key: 'row:' + item.uid,
        time: item.decided_at,
        kind: 'decision',
        text: `Policy decided: ${POLICY_RESULT_LABEL[item.policy_result]}`,
        detail: item.decision_id,
        here,
      });
    }
  }

  for (const step of trip) {
    const unit = step.resource_id.toUpperCase();
    add(
      {
        key: `trip:${step.sequence}:${step.resource_id}`,
        time: step.time,
        kind: 'trip',
        text: `${unit} ${TRIP_PHASE[step.phase] ?? step.phase.replaceAll('_', ' ')}`,
        detail: `Simulated trip, ${step.decision_id}`,
      },
      step.sequence,
    );
  }

  if (closed_at) {
    add({ key: 'close', time: closed_at, kind: 'close', text: caseEnd({ case_state: 'closed', closed_how: row.closed_how }), detail: null });
  }

  const at = (iso: string) => time(iso) || 0;
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => at(a.item.time) - at(b.item.time) || RANK[a.item.kind] - RANK[b.item.kind] || a.item.seq - b.item.seq || a.index - b.index)
    .map(({ item: { seq: _seq, ...item } }) => item);
}

/** The stored reports are those of the whole case, so some can be newer than the record that is open. */
export function arrivedAfter(report: Pick<IncidentReport, 'simulated_time'>, decidedAt: HistoryRow['decided_at']): boolean {
  const reported = time(report.simulated_time);
  const decided = time(decidedAt);
  return Number.isFinite(reported) && Number.isFinite(decided) && reported > decided;
}

/** What to say above the policy checks: whose they are, or why there are none. */
export function checksNote(detail: Pick<HistoryDetail, 'row' | 'decision' | 'checks' | 'checks_decision_id'>): {
  heading: string | null;
  empty: string | null;
} {
  const { row, decision, checks, checks_decision_id: owner } = detail;
  const signed = !!row.override_type;
  if (owner === null) {
    return { heading: null, empty: signed ? 'A signed override runs no checks, and no earlier policy decision was found.' : 'No checks were stored for this record.' };
  }
  const empty = checks.length ? null : 'No checks were stored for this record.';
  if (owner === decision.decision_id) return { heading: null, empty };
  return { heading: `Checks of ${owner}.${signed ? ' A signed override runs no checks of its own.' : ''}`, empty };
}

/** A sentence when there is no audit list to show, and why. Null when there are entries. */
export function auditNote(detail: Pick<HistoryDetail, 'audit' | 'audit_available'>): string | null {
  if (!detail.audit_available) return 'The newest audit record of this run was not found, or the file could not be read. It may be another file, or records may have been changed or removed.';
  return detail.audit.length ? null : 'No audit entry names a decision of this case.';
}

/**
 * The same record in Trust & Audit: its trace shows the record and every record of its case. The uid names one
 * run, so the link is right for an earlier run too. `tabUrl` drops the address parts of this page and returns a
 * relative address, and `paramUrl` needs a full one, so the two are put together here.
 */
export function trustAuditUrl(href: string, uid: string): string {
  const audit = new URL(tabUrl(href, 'audit'), href).href;
  return paramUrl(audit, { tab: 'trace', record: uid });
}

/**
 * The mode that Laya was in when it gave the advice on the record. A signature is stored later, so its own
 * mode is not the mode of the answer: the answer belongs to the policy decision that the signature follows.
 */
export function layaModeOf(detail: Pick<HistoryDetail, 'row' | 'case_rows' | 'checks_decision_id'>): string | null {
  const { row, case_rows, checks_decision_id } = detail;
  if (!row.override_type) return row.laya_mode;
  return case_rows.find((item) => item.decision_id === checks_decision_id && !item.override_type)?.laya_mode ?? null;
}
