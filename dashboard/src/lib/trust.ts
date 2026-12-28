/** Pure logic of the Trust & Audit page and the permission texts of the case panel. */
import { INCIDENT_TYPE_LABEL } from '../components/ops/opsData';
import type {
  Access,
  AnalyticsResponse,
  ChainResponse,
  ChainRow,
  CheckResult,
  CopyTestResponse,
  HistoryDetail,
  HistoryRow,
  Permission,
} from '../types/history';
import { conflictsIn, modelsRan } from './cases';
import { adviceSource } from './engine';
import { list, typeName } from './explain';
import { priorityOf } from './history';
import { OVERRIDE_LABEL, POLICY_RESULT_LABEL, caseEnd } from './historyText';
import { isUnreadable } from './reports';
import { words } from './story';
import { unitComparison } from './unitCompare';

export type Tone = 'red' | 'amber' | 'green' | 'blue' | 'grey';
export interface Status {
  tone: Tone;
  word: string;
}
export interface Verdict extends Status {
  title: string;
  text: string;
}

export const TRUST_TABS = ['overview', 'trace', 'checks', 'fairness', 'chain'] as const;
export type TrustTab = (typeof TRUST_TABS)[number];
export const readTrustTab = (value: string | null): TrustTab => ((TRUST_TABS as readonly string[]).includes(value ?? '') ? (value as TrustTab) : 'overview');

/** Why a button is off. The server refuses too, so this only saves a useless click. */
export const NO_PERMISSION: Record<Extract<Permission, 'decide' | 'resolve' | 'verify'>, string> = {
  decide: 'Your role cannot decide cases. Ask a reviewer or a manager.',
  resolve: 'Your role cannot close incidents. Ask an operator or a manager.',
  verify: 'Your role cannot start a new check of the audit chain. Ask a reviewer, an auditor or a manager.',
};

/** Who signs. With sign-in on it is the signed-in account, whatever a form says. In the open demo nobody is named. */
export function signer(access: Access | null | undefined): { username: string; label: string } | null {
  if (!access?.login_required || !access.user) return null;
  const { name, username } = access.user;
  return { username, label: name && name !== username ? `${name} (${username})` : username };
}

/** A refusal shows the sentence of the server, without the status in brackets. */
export const withoutForbiddenPrefix = (message: string) => message.replace(/^\[403\]\s*/, '');

export const stamp = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
export const CHAIN_CLOSING = 'A valid chain shows that records were not changed after they were written. It does not show that a decision was right.';

// ---------- audit chain ----------

/**
 * `error`: a newer check failed. `running`: a newer check is running. A result that was good is then not current, so it turns
 * grey. A result that was broken stays red: nothing that happened since can undo it.
 */
export function chainVerdict(chain: ChainResponse | null, error: string | null = null, running = false): Verdict {
  if (!chain) {
    return error
      ? { tone: 'grey', word: 'Not checked', title: 'The check did not run', text: error }
      : { tone: 'grey', word: 'Not checked', title: 'Not checked yet', text: 'Run the check to compare every hash.' };
  }
  // A role that may not verify gets no verdict from the server. That is not a good result, and not a broken one.
  if (chain.ok === null || chain.checked_at === null) {
    return { tone: 'grey', word: 'Not checked', title: 'Not checked', text: 'Your role cannot check the audit chain, so it gets no result. Ask a reviewer, an auditor or a manager.' };
  }
  const checked = `Checked ${stamp(chain.checked_at)}.`;
  if (chain.ok && chain.newest_seen_missing) {
    return {
      tone: 'amber',
      word: 'Records missing',
      title: 'Records are missing at the end',
      text: `The newest record that the history saw is not in the audit file. Records were removed, or the audit file was replaced. ${checked}`,
    };
  }
  if (chain.ok && (error || running)) {
    const earlier = chain.entry_count === 0 ? 'the chain had no records' : chain.entry_count === 1 ? 'the only record matched' : `all ${chain.entry_count} records matched`;
    return {
      tone: 'grey',
      word: 'Not checked',
      title: error ? 'The last check did not run' : 'Checking again',
      text: `${error ? `${error} ` : ''}The earlier result, ${checked.charAt(0).toLowerCase()}${checked.slice(1, -1)}, said that ${earlier}. It is not current.`,
    };
  }
  if (!chain.ok) {
    const text =
      chain.broken_at == null
        ? 'The check failed and did not say which record. Records cannot be proven unchanged.'
        : `Record number ${chain.broken_at} of ${chain.entry_count} does not match its hash. Records from there on cannot be proven unchanged.`;
    return { tone: 'red', word: 'Broken', title: 'The audit chain is broken', text: `${text} ${checked}` };
  }
  if (chain.entry_count === 0) {
    return { tone: 'grey', word: 'Nothing to check', title: 'No records yet', text: `The chain has no records, so there is nothing to compare. ${checked}` };
  }
  return {
    tone: 'green',
    word: 'Verified',
    title: chain.entry_count === 1 ? 'The only record matches' : `All ${chain.entry_count} records match`,
    text: `The server recalculated every hash. ${checked}`,
  };
}

/** Green only while the whole chain is intact: a broken chain leaves nothing green. */
export function chainRowStatus(row: ChainRow, chain: ChainResponse, stale = false): Status {
  if (row.entry === null) return { tone: 'red', word: 'Cannot be read' };
  if (chain.ok === null || row.result === null) return { tone: 'grey', word: 'Not checked' };
  if (row.result === 'broken') return { tone: 'red', word: 'Does not match' };
  if (row.result === 'after_break') return { tone: 'red', word: 'After the break' };
  return { tone: chain.ok && !chain.newest_seen_missing && !stale ? 'green' : 'grey', word: 'Matches' };
}

/** The start of a hash, enough to compare by eye. The full hash stays in the title and the details. */
export const shortHash = (hash: string) => (hash === 'sha256:genesis' ? 'Start' : `${hash.replace(/^sha256:/, '').slice(0, 12)}…`);

/** The offset of the page that holds a position, in a list that is sorted newest first. */
export function offsetOfPosition(position: number, total: number, size: number): number {
  if (position < 1 || position > total) return 0;
  return Math.floor((total - position) / size) * size;
}

/** The test on an edited copy is never green: it says nothing about the real chain. */
export function copyTestVerdict(test: CopyTestResponse): Verdict {
  const changed = `In a copy in memory, the field ${test.changed_field} of record ${test.changed_entry_id} was changed`;
  const kept = 'The stored records were not changed.';
  const real = test.real_chain_ok ? '' : ' The real chain is already broken, so this test says nothing new.';
  if (!test.detected && !test.real_chain_ok) {
    const stop =
      test.broken_at == null ? 'The check stopped early.' : `The check stopped at record number ${test.broken_at}${test.broken_at < test.changed_position ? ', before the edited one' : ''}.`;
    return {
      tone: 'grey',
      word: 'Not tested',
      title: 'Test: the edit was not reached',
      text: `${changed}. ${stop} The real chain is already broken, so this test says nothing about that edit. ${kept}`,
    };
  }
  if (!test.detected) {
    return { tone: 'red', word: 'Edit missed', title: 'Test: the edit was missed', text: `${changed}, and the check did not find it. ${kept}${real}` };
  }
  const where = test.broken_at == null ? 'The check found it.' : `The check stopped at record number ${test.broken_at}.`;
  return { tone: 'blue', word: 'Edit found', title: 'Test: the edit was found', text: `${changed}. ${where} ${kept}${real}` };
}

// ---------- overview ----------

export interface Source<T> {
  data: T | null;
  error: string | null;
  /** Still waiting for the first answer. */
  loading?: boolean;
  /** A newer check is running, so the answer is not current. */
  running?: boolean;
}
export type LineLink = { label: string } & ({ tab: TrustTab } | { view: 'history' });
export interface OverviewLine extends Status {
  id: 'chain' | 'policy' | 'person' | 'held' | 'fairness';
  title: string;
  figure: string | null;
  text: string;
  link: LineLink;
}

export interface FairnessRow {
  zone: AnalyticsResponse['fairness'][number]['zone'];
  cases: number;
  held: number;
  responses: number;
  enough: boolean;
}
export function fairnessRows(analytics: AnalyticsResponse) {
  const rows: FairnessRow[] = analytics.fairness.map(({ zone, cases, held, responses, enough_data }) => ({ zone, cases, held, responses, enough: enough_data }));
  return {
    rows,
    need: analytics.fairness_minimum,
    zonesReady: rows.filter((row) => row.enough).length,
    allEnough: rows.length > 0 && rows.every((row) => row.enough),
  };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function overviewLines(chain: Source<ChainResponse>, analytics: Source<AnalyticsResponse>): OverviewLine[] {
  const verdict = chainVerdict(chain.data, chain.error, chain.running);
  const checking = !chain.data && !chain.error && chain.loading;
  const lines: OverviewLine[] = [
    {
      id: 'chain',
      title: 'Audit chain',
      figure: chain.data ? plural(chain.data.entry_count, 'record') : null,
      text: checking ? 'Checking every record…' : `${verdict.title}. ${verdict.text}`,
      tone: verdict.tone,
      word: checking ? 'Checking' : verdict.word,
      link: { tab: 'chain', label: 'Open the audit chain' },
    },
  ];
  const data = analytics.data;
  if (!data) {
    const waiting = !analytics.error && analytics.loading;
    const text = waiting ? 'Loading the stored decisions…' : `The stored decisions could not be loaded. ${analytics.error ?? ''}`.trim();
    const off = { figure: null, tone: 'grey', word: waiting ? 'Loading' : 'Not loaded', text } as const;
    return [
      ...lines,
      { id: 'policy', title: 'Fixed policy rules', link: { tab: 'checks', label: 'See the checks' }, ...off },
      { id: 'person', title: 'A person can change a decision', link: { view: 'history', label: 'See decisions' }, ...off },
      { id: 'held', title: 'Held for a person', link: { view: 'history', label: 'See decisions' }, ...off },
      { id: 'fairness', title: 'Fairness between zones', link: { tab: 'fairness', label: 'See the counts' }, ...off },
    ];
  }
  // `decisions` also counts the changes that a person signed, so the figure is the sum of the results that policy gave.
  const decided = data.policy_results.reduce((sum, { n }) => sum + n, 0);
  const results = data.policy_results
    .filter(({ n }) => n > 0)
    .map(({ key, n }) => `${POLICY_RESULT_LABEL[key as keyof typeof POLICY_RESULT_LABEL] ?? key} ${n}`)
    .join(', ');
  lines.push({
    id: 'policy',
    title: 'Fixed policy rules',
    figure: plural(decided, 'policy decision'),
    text: `Policy applies fixed rules to each report, and can stop one early. Only policy or a person can allow a dispatch. ${decided ? `Stored results: ${results}.` : 'No policy decision is stored yet.'}`,
    tone: decided ? 'blue' : 'grey',
    word: decided ? 'In use' : 'No decisions yet',
    link: { tab: 'checks', label: 'See the checks' },
  });
  lines.push({
    id: 'person',
    title: 'A person can change a decision',
    figure: `${data.cases_changed_by_person} of ${plural(data.cases, 'case')}`,
    text: `A person can approve, change, reject or ask for another check. Each change is signed with a name and a written reason.${data.cases_changed_by_person ? '' : ' No stored case was changed by a person.'}`,
    tone: data.cases_changed_by_person ? 'blue' : 'grey',
    word: data.cases_changed_by_person ? 'In use' : 'Not used yet',
    link: { view: 'history', label: 'See decisions' },
  });
  lines.push({
    id: 'held',
    title: 'Held for a person',
    figure: `${data.cases_held} of ${plural(data.cases, 'case')}`,
    text: data.cases_held
      ? `Policy held ${data.cases_held} of ${plural(data.cases, 'stored case')} for a person to decide. A held case sends no unit until a person decides.`
      : 'Policy held no stored case for a person.',
    tone: data.cases_held ? 'blue' : 'grey',
    word: data.cases_held ? 'In use' : 'None held',
    link: { view: 'history', label: 'See decisions' },
  });
  const fair = fairnessRows(data);
  lines.push({
    id: 'fairness',
    title: 'Fairness between zones',
    figure: `${fair.zonesReady} of ${plural(fair.rows.length, 'zone')}`,
    text: fair.allEnough
      ? 'Every zone has enough cases where a unit arrived to look at. This page shows counts only and gives no verdict.'
      : `A comparison needs at least ${fair.need} cases where a unit arrived in each zone. ${fair.zonesReady} of ${plural(fair.rows.length, 'zone')} ${fair.zonesReady === 1 ? 'has' : 'have'} that many.`,
    tone: 'grey',
    word: fair.allEnough ? 'Counts only' : 'Not enough data',
    link: { tab: 'fairness', label: 'See the counts' },
  });
  return lines;
}

// ---------- policy checks over the cases of a run ----------

export function checkCounts(checks: readonly { result: CheckResult }[]): Record<CheckResult, number> {
  const counts: Record<CheckResult, number> = { passed: 0, review: 0, failed: 0, not_applicable: 0 };
  for (const { result } of checks) counts[result] += 1;
  return counts;
}
export function checkSummary(checks: readonly { result: CheckResult }[]): string {
  const { passed, review, failed, not_applicable } = checkCounts(checks);
  return `${passed} passed, ${review} ${review === 1 ? 'needs' : 'need'} review, ${failed} failed, ${not_applicable} not applicable.`;
}

// ---------- the trace of one stored decision ----------

export interface TraceStep {
  id: 'report' | 'joined' | 'classifier' | 'laya' | 'checks' | 'policy' | 'person' | 'units' | 'outcome';
  title: string;
  /** Who acted: a source, a model, the fixed rules or a person. */
  actor: string;
  text: string;
  /** The value as stored, short. */
  stored: string | null;
  /** Simulated time. */
  time: string | null;
  note: Status | null;
}

const NO_DATA: Status = { tone: 'grey', word: 'No data' };
const score = (value: number | null | undefined) => (value == null ? 'none' : value.toFixed(2));

function reportStep({ incident, reports, validations }: HistoryDetail): TraceStep {
  const base = { id: 'report', title: 'Report' } as const;
  // The server sends no incident for a report that could not be read, only the errors of its checks.
  const code = validations.flatMap((result) => result.hard_errors)[0]?.code ?? null;
  if (incident ? isUnreadable(incident) : code !== null) {
    return {
      ...base,
      actor: 'Input checks, fixed rules',
      text: 'The report could not be read, so it was not used. Its type, place and time are not shown.',
      stored: code,
      time: null,
      note: { tone: 'red', word: 'Not used' },
    };
  }
  if (!incident) return { ...base, actor: 'Reporter', text: 'No report is stored for this record.', stored: null, time: null, note: NO_DATA };
  const first = reports[0];
  const what = `${INCIDENT_TYPE_LABEL[incident.incident_type]} reported in ${incident.zone}.`;
  if (!first) {
    return { ...base, actor: incident.source_ids.join(', ') || 'Source not stored', text: `${what} The text of the report is not stored in this record.`, stored: incident.incident_id, time: null, note: null };
  }
  const { severity, injuries_reported } = first.reported_attributes;
  return {
    ...base,
    actor: `Source ${first.source_id}`,
    text: `${what}${severity ? ` Severity: ${words(severity)}.` : ''} Injuries reported: ${injuries_reported ?? 'not given'}.`,
    stored: incident.incident_id,
    time: first.simulated_time,
    note: null,
  };
}

function joinedStep({ reports, validations, decision }: HistoryDetail): TraceStep {
  const sources = [...new Set(reports.map((report) => report.source_id))];
  // The reports belong to the case as it is now. A later report can have joined after this decision.
  const parts = [
    reports.length === 0
      ? 'No reports are stored.'
      : reports.length === 1
        ? 'The case has one report so far. No second source confirms it.'
        : `The case now has ${reports.length} reports from ${list(sources)}, joined into one case. Some may have come after this decision.`,
  ];
  const conflicts = decision.signals ? conflictsIn(decision) : [];
  if (conflicts.length) parts.push(`The reports disagree about ${list(conflicts)}. Neither is treated as false.`);
  const refused = validations.filter((result) => result.hard_errors.length > 0).length;
  if (refused) parts.push(`${plural(refused, reports.length ? 'more report' : 'report')} failed the input checks and ${refused === 1 ? 'is' : 'are'} not shown.`);
  if (decision.trust) {
    const { mean_veracity, flagged_sources } = decision.trust;
    parts.push(`Source trust: mean veracity ${mean_veracity.toFixed(2)}, ${flagged_sources.length ? `flagged: ${list(flagged_sources)}` : 'no source flagged'}.`);
  }
  return { id: 'joined', title: 'Reports joined', actor: 'Input checks and correlation, fixed rules', text: parts.join(' '), stored: plural(reports.length, 'report'), time: null, note: null };
}

function classifierStep({ decision }: HistoryDetail): TraceStep {
  const base = { id: 'classifier', title: 'Severity classifier', actor: 'Severity classifier', time: decision.decision_time_simulated } as const;
  const severity = decision.signals?.severity;
  if (!severity) return { ...base, text: 'No classifier answer is stored for this decision.', stored: null, note: NO_DATA };
  if (!modelsRan(decision)) return { ...base, text: 'Did not run. The report failed the input checks.', stored: null, note: { tone: 'grey', word: 'Did not run' } };
  if (severity.status === 'ok' && severity.prediction) {
    return { ...base, text: `Rates this ${words(severity.prediction)}. Score ${score(severity.confidence)}: how sure the classifier is of its own answer.`, stored: `${severity.prediction} ${score(severity.confidence)}`, note: null };
  }
  return { ...base, text: 'Gave no usable rating.', stored: severity.status, note: null };
}

function layaStep({ decision, row }: HistoryDetail): TraceStep {
  const base = { id: 'laya', title: 'Laya’s advice', actor: 'Laya, the AI adviser. Advice only', time: decision.decision_time_simulated } as const;
  const { laya } = decision;
  if (!laya) {
    const ran = decision.signals ? modelsRan(decision) : true;
    return ran
      ? { ...base, text: 'No advice is stored for this decision.', stored: null, note: NO_DATA }
      : { ...base, text: 'Did not run. The report failed the input checks.', stored: null, note: { tone: 'grey', word: 'Did not run' } };
  }
  if (laya.status !== 'ok' || !laya.suggested_priority) return { ...base, text: `Gave no usable advice (${laya.status}).`, stored: laya.status, note: null };
  const asks = laya.suggested_needs_human_review ? 'asks for a person' : 'does not ask for a person';
  const type = laya.recommended_resource_type ? ` and ${typeName(laya.recommended_resource_type)}` : '';
  const source = adviceSource(laya) || (row.laya_mode === 'mock' ? 'In this demonstration mode the score is a fixed test value.' : '');
  return {
    ...base,
    text: `Suggests ${words(laya.suggested_priority)}${type}, and ${asks}. Score ${score(decision.laya_answer_confidence)}. It is not calibrated on real incidents. Laya mode when stored: ${row.laya_mode}. ${source}`.trim(),
    stored: `${laya.suggested_priority}, ${asks}`,
    note: null,
  };
}

function checksStep({ decision, checks, checks_decision_id }: HistoryDetail): TraceStep {
  const base = { id: 'checks', title: 'Policy checks', actor: `Policy, fixed rules, version ${decision.policy_version}`, time: decision.decision_time_simulated } as const;
  if (!checks.length) return { ...base, text: 'No checks are stored for this record.', stored: null, note: NO_DATA };
  const { review, failed } = checkCounts(checks);
  const other = checks_decision_id && checks_decision_id !== decision.decision_id ? ` These are the checks of ${checks_decision_id}. A person's change runs no checks.` : '';
  return {
    ...base,
    text: `${checkSummary(checks)}${other}`,
    stored: plural(checks.length, 'check'),
    note: failed ? { tone: 'red', word: 'Failed' } : review ? { tone: 'amber', word: 'Needs review' } : null,
  };
}

const POLICY_NOTE: Record<HistoryRow['policy_result'], Status | null> = {
  allowed: null,
  held: { tone: 'amber', word: POLICY_RESULT_LABEL.held },
  escalated: { tone: 'amber', word: POLICY_RESULT_LABEL.escalated },
  rejected: { tone: 'red', word: POLICY_RESULT_LABEL.rejected },
};

function policyStep({ decision, row, checks_decision_id }: HistoryDetail): TraceStep {
  const signed = row.override_type !== null;
  // A rejected report and a missing severity answer leave only a placeholder priority, which is not a result.
  const placeholder = row.policy_result === 'rejected' || decision.signals?.severity?.status !== 'ok';
  // The record before a signed one can be another person's change, so the pointer is the decision that the checks belong to.
  const policyRecord = checks_decision_id && checks_decision_id !== decision.decision_id ? ` The rules that applied are in ${checks_decision_id}.` : '';
  const text = signed
    ? `${POLICY_RESULT_LABEL[row.policy_result]}. This is what policy decided before the change.${policyRecord}`
    : `${POLICY_RESULT_LABEL[row.policy_result]}.${placeholder ? '' : ` Priority ${words(decision.priority)}.`}`;
  return {
    id: 'policy',
    title: 'Policy result',
    actor: `Policy, fixed rules, version ${decision.policy_version}`,
    text,
    stored: signed ? row.policy_result : [row.policy_result, ...decision.matched_rules].join(', '),
    time: decision.decision_time_simulated,
    note: POLICY_NOTE[row.policy_result],
  };
}

function personStep({ decision, row }: HistoryDetail): TraceStep {
  const o = decision.override;
  const parts = [`${OVERRIDE_LABEL[row.override_type!]}.`, `Reason: “${row.override_reason ?? o?.reason ?? 'not stored'}”.`, ];
  const priority = priorityOf(row, decision);
  if (priority) parts.push(`Priority in this record: ${words(priority)}.`);
  if (o?.cited_clause) parts.push(`Clause cited: ${o.cited_clause}.`);
  if (o?.impact_tier) parts.push(`Impact tier: ${words(o.impact_tier)}.`);
  if (o?.context_code) parts.push(`Outside context: ${words(o.context_code)}.`);
  if (o?.break_glass) parts.push('Break-glass override: flagged for review after the event.');
  return {
    id: 'person',
    title: 'Person',
    actor: row.override_by ?? o?.operator_id ?? 'Name not stored',
    text: parts.join(' '),
    stored: row.override_type,
    time: row.decided_at,
    note: o?.break_glass ? { tone: 'amber', word: 'Break-glass' } : null,
  };
}

function unitsStep({ decision, row }: HistoryDetail): TraceStep {
  const view = unitComparison(decision);
  // A signed record copies the time of the decision that it follows. Only an approval compares units again, when it is signed.
  const time = row.override_type === 'ASSIGN_RESOURCES' ? row.decided_at : decision.decision_time_simulated;
  const base = { id: 'units', title: 'Units', actor: 'Allocation rules, fixed', time, note: null } as const;
  if (view.why) return { ...base, text: [view.why, ...view.shortages.map((line) => `${line}.`)].join(' '), stored: null };
  const chosen = view.rows.filter((unit) => unit.chosen).map((unit) => unit.label);
  const text = [`Looked at ${plural(view.rows.length, 'unit')}.`, chosen.length ? `Chosen: ${chosen.join(', ')}.` : 'None was chosen.', view.claim, ...view.shortages.map((line) => `${line}.`)];
  return { ...base, text: text.filter(Boolean).join(' '), stored: chosen.join(', ') || null };
}

function outcomeStep({ row, trip, closed_at, audit, case_rows }: HistoryDetail): TraceStep {
  const closer = audit.find((entry) => entry.action === 'INCIDENT_RESOLVED' && entry.actor !== 'system')?.actor;
  const dismisser = case_rows.find((item) => item.override_type === 'DISMISS_INCIDENT')?.override_by;
  const actor =
    row.closed_how === 'responded'
      ? 'Simulation, trip engine'
      : row.closed_how === 'dismissed'
        ? (dismisser ?? 'A person')
        : row.closed_how === 'closed_by_person'
          ? (closer ?? 'A person')
          : row.case_state === 'unfinished'
            ? 'No one. The run ended'
            : 'No one yet';
  const last = trip.at(-1);
  const steps = last ? `. ${plural(trip.length, 'simulated trip step')} ${trip.length === 1 ? 'is' : 'are'} stored, the last is ${last.phase}.` : '';
  return {
    id: 'outcome',
    title: 'Outcome',
    actor,
    text: `${caseEnd(row)}${steps}`,
    stored: [row.case_state, row.closed_how].filter(Boolean).join(', '),
    time: closed_at,
    note: null,
  };
}

export function traceSteps(detail: HistoryDetail): TraceStep[] {
  const steps = [reportStep(detail), joinedStep(detail), classifierStep(detail), layaStep(detail), checksStep(detail), policyStep(detail)];
  if (detail.row.override_type) steps.push(personStep(detail));
  steps.push(unitsStep(detail), outcomeStep(detail));
  return steps;
}

/** Every record of the case, so that a reader can move between a decision and the changes after it. */
export const otherRecords = ({ case_rows, row }: HistoryDetail) =>
  case_rows.map((item) => ({
    uid: item.uid,
    decisionId: item.decision_id,
    what: item.override_type ? OVERRIDE_LABEL[item.override_type] : POLICY_RESULT_LABEL[item.policy_result],
    current: item.uid === row.uid,
  }));

export function recordLabel(row: HistoryRow): string {
  const what = row.incident_type && row.zone ? `${INCIDENT_TYPE_LABEL[row.incident_type]}, ${row.zone}` : 'unreadable report';
  const marks = [row.override_type ? "a person's change" : null, row.current_run ? null : 'earlier run'].filter(Boolean);
  return `${row.decision_id}: ${what}${marks.length ? ` (${marks.join(', ')})` : ''}`;
}
