import { describe, expect, it } from 'vitest';
import type { DecisionRecord, IncidentReport } from '../types/api';
import type {
  Access,
  AnalyticsResponse,
  ChainResponse,
  ChainRow,
  CopyTestResponse,
  HistoryDetail,
  HistoryRow,
  PolicyCheck,
} from '../types/history';
import {
  CHAIN_CLOSING,
  NO_PERMISSION,
  chainRowStatus,
  chainVerdict,
  checkSummary,
  copyTestVerdict,
  fairnessRows,
  offsetOfPosition,
  otherRecords,
  overviewLines,
  readTrustTab,
  recordLabel,
  shortHash,
  signer,
  stamp,
  traceSteps,
  withoutForbiddenPrefix,
} from './trust';

const chain = (fields: Partial<ChainResponse> = {}): ChainResponse => ({
  ok: true,
  entry_count: 12,
  broken_at: null,
  newest_seen_missing: false,
  checked_at: '2026-12-25T10:00:05Z',
  rows: [],
  total: 12,
  ...fields,
});
const broken = chain({ ok: false, broken_at: 4 });

describe('the audit chain verdict', () => {
  it('says verified, with the time of the check, only when the server found no break', () => {
    const verdict = chainVerdict(chain());
    expect(verdict).toMatchObject({ tone: 'green', word: 'Verified', title: 'All 12 records match' });
    expect(verdict.text).toContain('Checked 2026-12-25 10:00:05 UTC');
  });

  it('shows a broken chain in red, with a word and the position of the break', () => {
    const verdict = chainVerdict(broken);
    expect(verdict).toMatchObject({ tone: 'red', word: 'Broken', title: 'The audit chain is broken' });
    expect(verdict.text).toContain('Record number 4 of 12 does not match its hash');
    expect(verdict.text).toContain('cannot be proven unchanged');
  });

  it('is not green when records are missing from the end, although every record that is left matches', () => {
    for (const cut of [chain({ newest_seen_missing: true }), chain({ newest_seen_missing: true, entry_count: 0, total: 0 })]) {
      const verdict = chainVerdict(cut);
      expect(verdict).toMatchObject({ tone: 'amber', word: 'Records missing' });
      expect(verdict.text).toContain('removed, or the audit file was replaced');
    }
    expect(chainVerdict(chain({ newest_seen_missing: true }), 'boom')).toMatchObject({ tone: 'amber' });
    expect(chainVerdict(chain({ newest_seen_missing: true, ok: false, broken_at: 4 }))).toMatchObject({ tone: 'red', word: 'Broken' });
    const row: ChainRow = { position: 1, entry: {} as ChainRow['entry'], entry_id: 'a-1', result: 'ok' };
    expect(chainRowStatus(row, chain({ newest_seen_missing: true })).tone).toBe('grey');
  });

  it('does not invent a position when the server gives none', () => {
    const verdict = chainVerdict(chain({ ok: false, broken_at: null }));
    expect(verdict.tone).toBe('red');
    expect(verdict.text).not.toMatch(/number/);
  });

  it('is grey, never green, when nothing was checked or there is nothing to check', () => {
    expect(chainVerdict(null)).toMatchObject({ tone: 'grey', word: 'Not checked' });
    expect(chainVerdict(null, 'The backend cannot be reached.')).toMatchObject({ tone: 'grey', text: 'The backend cannot be reached.' });
    expect(chainVerdict(chain({ entry_count: 0, total: 0 }))).toMatchObject({ tone: 'grey', word: 'Nothing to check' });
  });

  it('writes one record in the singular', () => {
    expect(chainVerdict(chain({ entry_count: 1, total: 1 })).title).toBe('The only record matches');
  });

  it('is grey, not green, when a newer check failed, and names the time of the earlier result', () => {
    const verdict = chainVerdict(chain(), 'The backend reported an error: boom');
    expect(verdict).toMatchObject({ tone: 'grey', word: 'Not checked', title: 'The last check did not run' });
    expect(verdict.text).toContain('The backend reported an error: boom');
    expect(verdict.text).toContain('2026-12-25 10:00:05 UTC');
    expect(verdict.text).toContain('all 12 records matched');
  });

  it('is grey, not green, while a newer check is running', () => {
    const verdict = chainVerdict(chain(), null, true);
    expect(verdict).toMatchObject({ tone: 'grey', word: 'Not checked', title: 'Checking again' });
    expect(verdict.text).toContain('2026-12-25 10:00:05 UTC');
  });

  it('stays red when the earlier result was broken, whatever happened since', () => {
    expect(chainVerdict(broken, 'boom')).toMatchObject({ tone: 'red', word: 'Broken' });
    expect(chainVerdict(broken, null, true)).toMatchObject({ tone: 'red', word: 'Broken' });
  });
});

describe('the audit chain verdict for a role that may not verify', () => {
  // The server sends no verdict to such a role: ok, broken_at and checked_at are null.
  const none = chain({ ok: null, broken_at: null, checked_at: null });

  it('says Not checked, never Verified or Broken, and does not read the missing time', () => {
    const verdict = chainVerdict(none);
    expect(verdict).toMatchObject({ tone: 'grey', word: 'Not checked' });
    expect(verdict.text).toMatch(/role/i);
    expect(verdict.text).not.toMatch(/Checked \d/);
    expect(chainVerdict(none, 'boom').word).toBe('Not checked');
    expect(chainVerdict(none, null, true).word).toBe('Not checked');
  });

  it('gives no green or red row, but still names a record that cannot be read', () => {
    const row = (result: ChainRow['result'], entry: ChainRow['entry'] = {} as ChainRow['entry']): ChainRow => ({ position: 1, entry, entry_id: 'a-1', result });
    expect(chainRowStatus(row(null), none)).toEqual({ tone: 'grey', word: 'Not checked' });
    expect(chainRowStatus(row('ok'), none)).toEqual({ tone: 'grey', word: 'Not checked' });
    expect(chainRowStatus(row(null, null), none)).toEqual({ tone: 'red', word: 'Cannot be read' });
  });

  it('shows Not checked on the overview, with the record count that the server still gives', () => {
    const lines = overviewLines({ data: none, error: null }, { data: null, error: null, loading: true });
    expect(lines[0]).toMatchObject({ id: 'chain', tone: 'grey', word: 'Not checked', figure: '12 records' });
    expect(lines[0].text).not.toMatch(/Verified|match|Broken/);
  });
});

describe('the result of one chain row', () => {
  const row = (result: ChainRow['result'], entry: ChainRow['entry'] = {} as ChainRow['entry']): ChainRow => ({ position: 1, entry, entry_id: 'a-1', result });

  it('is green only while the whole chain is intact', () => {
    expect(chainRowStatus(row('ok'), chain())).toEqual({ tone: 'green', word: 'Matches' });
    expect(chainRowStatus(row('ok'), broken)).toEqual({ tone: 'grey', word: 'Matches' });
  });

  it('marks the break, the records after it and a record that cannot be read in red', () => {
    expect(chainRowStatus(row('broken'), broken)).toEqual({ tone: 'red', word: 'Does not match' });
    expect(chainRowStatus(row('after_break'), broken)).toEqual({ tone: 'red', word: 'After the break' });
    expect(chainRowStatus(row('ok', null), chain())).toEqual({ tone: 'red', word: 'Cannot be read' });
  });

  it('is not green either while a newer check is running or after one failed', () => {
    expect(chainRowStatus(row('ok'), chain(), true)).toEqual({ tone: 'grey', word: 'Matches' });
    expect(chainRowStatus(row('broken'), broken, true)).toEqual({ tone: 'red', word: 'Does not match' });
  });

  it('never gives a green row to a broken chain, whatever the row says', () => {
    for (const result of ['ok', 'broken', 'after_break'] as const) expect(chainRowStatus(row(result), broken).tone).not.toBe('green');
  });
});

describe('showing a hash', () => {
  it('shortens it and names the first record by its place', () => {
    expect(shortHash('sha256:0123456789abcdef0123')).toBe('0123456789ab…');
    expect(shortHash('sha256:genesis')).toBe('Start');
  });
});

describe('finding a record in the pages of a newest-first list', () => {
  it('gives the offset of the page that holds a position', () => {
    expect(offsetOfPosition(12, 12, 5)).toBe(0);
    expect(offsetOfPosition(8, 12, 5)).toBe(0);
    expect(offsetOfPosition(7, 12, 5)).toBe(5);
    expect(offsetOfPosition(1, 12, 5)).toBe(10);
  });

  it('stays on the first page for a position outside the list', () => {
    expect(offsetOfPosition(0, 12, 5)).toBe(0);
    expect(offsetOfPosition(13, 12, 5)).toBe(0);
  });
});

describe('the test on an edited copy', () => {
  const test = (fields: Partial<CopyTestResponse> = {}): CopyTestResponse => ({
    changed_position: 6,
    changed_entry_id: 'aud-0006',
    changed_field: 'reason',
    original_value: 'Called the scene.',
    changed_value: 'Called the sceme.',
    detected: true,
    broken_at: 6,
    entry_count: 12,
    real_chain_ok: true,
    ...fields,
  });

  it('says what changed, that the check found it, and that the stored records were not touched', () => {
    const verdict = copyTestVerdict(test());
    expect(verdict.title).toBe('Test: the edit was found');
    expect(verdict.text).toContain('field reason of record aud-0006');
    expect(verdict.text).toContain('stopped at record number 6');
    expect(verdict.text).toContain('The stored records were not changed.');
    expect(verdict.tone).not.toBe('green');
  });

  it('says so, in red, when the check missed the edit', () => {
    const verdict = copyTestVerdict(test({ detected: false, broken_at: null }));
    expect(verdict).toMatchObject({ tone: 'red', word: 'Edit missed', title: 'Test: the edit was missed' });
    expect(verdict.text).toContain('did not find it');
  });

  it('says when the real chain is already broken', () => {
    expect(copyTestVerdict(test({ real_chain_ok: false })).text).toContain('The real chain is already broken');
  });

  it('does not blame the check when it stopped at a real break before the edited record', () => {
    const verdict = copyTestVerdict(test({ detected: false, real_chain_ok: false, broken_at: 2 }));
    expect(verdict).toMatchObject({ tone: 'grey', word: 'Not tested', title: 'Test: the edit was not reached' });
    expect(verdict.text).toContain('The check stopped at record number 2, before the edited one.');
    expect(verdict.text).not.toContain('did not find it');
  });

  it('keeps the closing sentence of the chain page word for word', () => {
    expect(CHAIN_CLOSING).toBe('A valid chain shows that records were not changed after they were written. It does not show that a decision was right.');
  });
});

describe('who signs, and how a refusal reads', () => {
  const access = (fields: Partial<Access>): Access => ({ login_required: true, user: { username: 'rev-amina', name: 'Amina Khan', role: 'reviewer' }, permissions: [], roles: [], ...fields });

  it('is the signed-in account when sign-in is on, and nobody in the open demo', () => {
    expect(signer(access({}))).toEqual({ username: 'rev-amina', label: 'Amina Khan (rev-amina)' });
    expect(signer(access({ user: { username: 'op-1', name: 'op-1', role: 'operator' } }))).toEqual({ username: 'op-1', label: 'op-1' });
    expect(signer(access({ login_required: false, user: null }))).toBeNull();
    expect(signer(access({ user: null }))).toBeNull();
    expect(signer(null)).toBeNull();
    expect(signer(undefined)).toBeNull();
  });

  it('shows the sentence of a 403 without its status', () => {
    expect(withoutForbiddenPrefix('[403] role auditor may not decide')).toBe('role auditor may not decide');
    expect(withoutForbiddenPrefix('[409] Incident is already resolved.')).toBe('[409] Incident is already resolved.');
    expect(withoutForbiddenPrefix('Operator ID is required')).toBe('Operator ID is required');
  });
});

describe('the sections of the page', () => {
  it('reads the address and falls back to the overview', () => {
    expect(readTrustTab('chain')).toBe('chain');
    expect(readTrustTab('checks')).toBe('checks');
    expect(readTrustTab(null)).toBe('overview');
    expect(readTrustTab('governance')).toBe('overview');
  });

  it('tells a role why a button is off', () => {
    expect(NO_PERMISSION.decide).toMatch(/cannot decide/);
    expect(NO_PERMISSION.resolve).toMatch(/cannot close/);
    expect(NO_PERMISSION.verify).toMatch(/cannot start a new check of the audit chain/);
  });

  it('writes a time without guessing a zone', () => {
    expect(stamp('2026-12-25T10:00:05.123456Z')).toBe('2026-12-25 10:00:05 UTC');
  });
});

const analytics = (fields: Partial<AnalyticsResponse> = {}): AnalyticsResponse => ({
  generated_at: '2026-12-25T10:00:00Z',
  decisions: 14,
  cases: 9,
  runs: 1,
  by_origin: [],
  first_recorded_at: null,
  last_recorded_at: null,
  parts: [],
  travel_by_zone: [],
  policy_results: [
    { key: 'allowed', n: 8 },
    { key: 'held', n: 5 },
  ],
  human_actions: [],
  policy_checks: [],
  cases_held: 4,
  cases_changed_by_person: 3,
  by_type: [],
  by_priority: [],
  by_zone: [],
  per_day: [],
  units_now: [],
  fairness: [
    { zone: 'north', cases: 3, held: 1, responses: 2, mean_response_s: 90, enough_data: false },
    { zone: 'south', cases: 4, held: 2, responses: 4, mean_response_s: 70, enough_data: false },
  ],
  fairness_minimum: 30,
  ...fields,
});
const ok = { data: chain(), error: null };
const loaded = { data: analytics(), error: null };
const line = (id: string, chainSource = ok, source = loaded) => overviewLines(chainSource, source).find((item) => item.id === id)!;

describe('the overview', () => {
  it('lists what protects a decision, each with a status word and a link to its proof', () => {
    const lines = overviewLines(ok, loaded);
    expect(lines.map((item) => item.id)).toEqual(['chain', 'policy', 'person', 'held', 'fairness']);
    for (const item of lines) {
      expect(item.word).not.toBe('');
      expect(item.link.label).not.toBe('');
    }
    expect(line('chain').link).toMatchObject({ tab: 'chain' });
    expect(line('policy').link).toMatchObject({ tab: 'checks' });
    expect(line('fairness').link).toMatchObject({ tab: 'fairness' });
    expect(line('person').link).toMatchObject({ view: 'history' });
  });

  it('puts a broken chain in red at the top and leaves nothing green for the chain', () => {
    const lines = overviewLines({ data: broken, error: null }, loaded);
    expect(lines[0]).toMatchObject({ id: 'chain', tone: 'red', word: 'Broken' });
    expect(lines[0].text).toContain('Record number 4 of 12');
  });

  it('counts only what the stored records say', () => {
    // The figure is the sum of the results, not `decisions`, which also counts the changes that a person signed.
    expect(line('policy')).toMatchObject({ figure: '13 policy decisions', word: 'In use' });
    expect(line('policy').text).toContain('Allowed 8, Held for a person 5');
    expect(line('person')).toMatchObject({ figure: '3 of 9 cases', word: 'In use' });
    expect(line('person').text).toContain('signed with a name and a written reason');
    expect(line('held')).toMatchObject({ figure: '4 of 9 cases' });
  });

  it('says that nothing happened yet instead of a green word', () => {
    const empty = { data: analytics({ decisions: 0, cases: 0, cases_held: 0, cases_changed_by_person: 0, policy_results: [] }), error: null };
    expect(line('policy', ok, empty).word).toBe('No decisions yet');
    const zeros = { data: analytics({ decisions: 0, policy_results: [{ key: 'allowed', n: 0 }, { key: 'held', n: 0 }] }), error: null };
    expect(line('policy', ok, zeros).text).toContain('No policy decision is stored yet.');
    expect(line('policy', ok, zeros).text).not.toContain('Allowed 0');
    expect(line('policy', ok, zeros).figure).toBe('0 policy decisions');
    expect(line('person', ok, empty)).toMatchObject({ word: 'Not used yet', tone: 'grey' });
    expect(line('held', ok, empty)).toMatchObject({ word: 'None held', tone: 'grey' });
  });

  it('shows a source that did not load as not loaded, with its reason', () => {
    const failed = overviewLines({ data: null, error: 'The backend cannot be reached.' }, { data: null, error: 'The backend cannot be reached.' });
    for (const item of failed) expect(item).toMatchObject({ tone: 'grey', figure: null });
    expect(failed.find((item) => item.id === 'policy')!.text).toContain('The backend cannot be reached.');
    expect(failed[0]).toMatchObject({ id: 'chain', word: 'Not checked' });
  });

  it('draws each line on its own while another source is still loading', () => {
    const lines = overviewLines({ data: broken, error: null }, { data: null, error: null, loading: true });
    expect(lines[0]).toMatchObject({ id: 'chain', tone: 'red', word: 'Broken' });
    expect(lines[1]).toMatchObject({ id: 'policy', tone: 'grey', word: 'Loading', figure: null });
    const checking = overviewLines({ data: null, error: null, loading: true }, loaded);
    expect(checking[0]).toMatchObject({ id: 'chain', tone: 'grey', word: 'Checking' });
    expect(checking[1].word).toBe('In use');
  });

  it('is not green when the check of the chain failed or is running again', () => {
    expect(overviewLines({ data: chain(), error: 'boom' }, loaded)[0]).toMatchObject({ tone: 'grey', word: 'Not checked' });
    expect(overviewLines({ data: chain(), error: null, running: true }, loaded)[0]).toMatchObject({ tone: 'grey', word: 'Not checked' });
    expect(overviewLines({ data: broken, error: 'boom' }, loaded)[0]).toMatchObject({ tone: 'red', word: 'Broken' });
  });

  it('gives no verdict on fairness, grey in every state', () => {
    expect(line('fairness')).toMatchObject({ tone: 'grey', word: 'Not enough data', figure: '0 of 2 zones' });
    const enough = { data: analytics({ fairness: [{ zone: 'north', cases: 40, held: 2, responses: 31, mean_response_s: 80, enough_data: true }] }), error: null };
    expect(line('fairness', ok, enough)).toMatchObject({ tone: 'grey', word: 'Counts only' });
    expect(line('fairness', ok, enough).text).toContain('gives no verdict');
    expect(line('fairness').text).toContain('cases where a unit arrived');
    expect(line('fairness').text).not.toContain('finished responses');
  });
});

describe('fairness by zone', () => {
  it('reads the minimum from the response and shows no difference between zones', () => {
    const view = fairnessRows(analytics({ fairness_minimum: 20 }));
    expect(view.need).toBe(20);
    expect(view.rows[1]).toMatchObject({ zone: 'south', cases: 4, held: 2, responses: 4, enough: false });
    expect(view.zonesReady).toBe(0);
    expect(view.allEnough).toBe(false);
    expect(JSON.stringify(view)).not.toMatch(/percent|%|gap|ratio/);
  });

  it('is enough only when every zone is', () => {
    const rows = [
      { zone: 'north' as const, cases: 40, held: 1, responses: 31, mean_response_s: 5, enough_data: true },
      { zone: 'south' as const, cases: 9, held: 1, responses: 9, mean_response_s: 5, enough_data: false },
    ];
    expect(fairnessRows(analytics({ fairness: rows }))).toMatchObject({ allEnough: false, zonesReady: 1 });
    expect(fairnessRows(analytics({ fairness: [rows[0]] })).allEnough).toBe(true);
    expect(fairnessRows(analytics({ fairness: [] })).allEnough).toBe(false);
  });
});

const check = (id: string, result: PolicyCheck['result'], detail = `${id} detail`): PolicyCheck => ({ id, name: `Check ${id}`, result, detail, rule_id: null });

const row = (fields: Partial<HistoryRow> = {}): HistoryRow => ({
  uid: 'run1.dec-00001',
  run: 'run1',
  current_run: true,
  decision_id: 'dec-00001',
  incident_id: 'inc-00001',
  recorded_at: '2026-12-25T10:00:00Z',
  decided_at: '2026-12-25T09:00:05Z',
  origin: 'demo',
  laya_mode: 'mock',
  incident_type: 'fire',
  zone: 'north',
  state: 'HOLD_FOR_HUMAN',
  priority: 'HIGH',
  policy_result: 'held',
  laya_status: 'ok',
  laya_priority: 'HIGH',
  laya_needs_human: true,
  override_type: null,
  override_by: null,
  override_reason: null,
  unit_ids: [],
  supersedes: null,
  latest: true,
  case_state: 'open',
  closed_how: null,
  ...fields,
});

const record = (fields: Partial<DecisionRecord> = {}) =>
  ({
    decision_id: 'dec-00001',
    incident_id: 'inc-00001',
    state: 'HOLD_FOR_HUMAN',
    priority: 'HIGH',
    policy_id: 'policy-1',
    policy_version: '1.2',
    matched_rules: ['R-LAYA-HUMAN-REVIEW-SUGGESTED-01'],
    signals: {
      severity: { status: 'ok', prediction: 'HIGH', confidence: 0.82 },
      traffic: { status: 'ok', confidence: 0.7 },
      data_quality: { data_quality_score: 0.9, anomaly: false, reasons: [] },
      situational_anomaly: false,
    },
    laya: { status: 'ok', suggested_priority: 'HIGH', suggested_needs_human_review: true, recommended_resource_type: 'fire_truck' },
    laya_answer_confidence: 0.5,
    overall_confidence: 0.5,
    unit_review: null,
    reasons: [],
    decision_time_simulated: '2026-12-25T09:00:02Z',
    ...fields,
  }) as unknown as DecisionRecord;

const report = (id: string, fields: object = {}) =>
  ({
  event_id: id,
  source_id: `source-${id}`,
  incident_type: 'fire',
  simulated_time: '2026-12-25T09:00:00Z',
  location: { zone: 'north', lat: 34, lon: 71, road_segment_id: 'road-1' },
  reported_attributes: { severity: 'severe', injuries_reported: 2 },
  ...fields,
  }) as unknown as IncidentReport;

const detail = (fields: Partial<HistoryDetail> = {}): HistoryDetail =>
  ({
    row: row(),
    decision: record(),
    incident: { incident_id: 'inc-00001', incident_type: 'fire', zone: 'north', validation_status: 'valid', source_ids: ['source-r1'], report_count: 1 },
    reports: [report('r1')],
    validations: [],
    checks: [check('a', 'passed'), check('b', 'review'), check('c', 'failed'), check('d', 'not_applicable')],
    checks_decision_id: 'dec-00001',
    trip: [],
    case_rows: [row()],
    closed_at: null,
    audit: [],
    audit_available: true,
    ...fields,
  }) as unknown as HistoryDetail;

const step = (view: HistoryDetail, id: string) => traceSteps(view).find((item) => item.id === id)!;
const ids = (view: HistoryDetail) => traceSteps(view).map((item) => item.id);

describe('the trace of one stored decision', () => {
  it('walks a held case without a signer from report to outcome and has no step for a person', () => {
    const view = detail();
    expect(ids(view)).toEqual(['report', 'joined', 'classifier', 'laya', 'checks', 'policy', 'units', 'outcome']);
    for (const item of traceSteps(view)) {
      expect(item.actor).not.toBe('');
      expect(item.text).not.toBe('');
    }
    expect(step(view, 'policy')).toMatchObject({ note: { tone: 'amber', word: 'Held for a person' } });
    expect(step(view, 'units').text).toContain('held for a person');
    expect(step(view, 'outcome').text).toBe('Open');
  });

  it('names the three voices separately and shows each stored value', () => {
    const view = detail();
    expect(step(view, 'classifier')).toMatchObject({ actor: 'Severity classifier', stored: 'HIGH 0.82' });
    expect(step(view, 'classifier').text).toContain('Rates this high');
    expect(step(view, 'laya')).toMatchObject({ actor: 'Laya, the AI adviser. Advice only', stored: 'HIGH, asks for a person' });
    expect(step(view, 'laya').text).toContain('Suggests high and fire truck, and asks for a person');
    expect(step(view, 'policy')).toMatchObject({ actor: 'Policy, fixed rules, version 1.2', stored: 'held, R-LAYA-HUMAN-REVIEW-SUGGESTED-01' });
  });

  it('adds the person after the policy step, signed with the stored name and reason', () => {
    const signed = row({
      decision_id: 'dec-00002',
      uid: 'run1.dec-00002',
      override_type: 'ASSIGN_RESOURCES',
      override_by: 'rev-amina',
      override_reason: 'Called the scene.',
      decided_at: '2026-12-25T09:05:00Z',
      supersedes: 'dec-00001',
    });
    const view = detail({
      row: signed,
      decision: record({
        decision_id: 'dec-00002',
        state: 'OVERRIDE_ACTIVE',
        override: { operator_id: 'rev-amina', override_type: 'ASSIGN_RESOURCES', reason: 'Called the scene.', timestamp: '2026-12-25T09:05:00Z', previous_state: 'HOLD_FOR_HUMAN', previous_priority: 'HIGH', cited_clause: 'R-LAYA-HUMAN-REVIEW-SUGGESTED-01', impact_tier: 'HIGH', break_glass: false },
      }),
      checks_decision_id: 'dec-00001',
    });
    expect(ids(view)).toEqual(['report', 'joined', 'classifier', 'laya', 'checks', 'policy', 'person', 'units', 'outcome']);
    expect(step(view, 'person')).toMatchObject({ actor: 'rev-amina', stored: 'ASSIGN_RESOURCES', time: '2026-12-25T09:05:00Z' });
    expect(step(view, 'person').text).toContain('Approved a response');
    expect(step(view, 'person').text).toContain('Reason: “Called the scene.”');
    expect(step(view, 'person').text).toContain('Clause cited: R-LAYA-HUMAN-REVIEW-SUGGESTED-01');
    // The policy voice keeps what policy decided, and does not take the person's state.
    expect(step(view, 'policy').text).toContain('Held for a person');
    expect(step(view, 'policy').text).toContain('before the change');
    expect(step(view, 'policy').stored).toBe('held');
    expect(step(view, 'checks').text).toContain('These are the checks of dec-00001. A person\'s change runs no checks.');
  });

  it('points to the policy record, not to a change of another person, and keeps the time of policy', () => {
    const second = row({ decision_id: 'dec-00003', uid: 'run1.dec-00003', override_type: 'CHANGE_PRIORITY', override_by: 'mgr-1', override_reason: 'x', decided_at: '2026-12-25T09:20:00Z', supersedes: 'dec-00002' });
    const view = detail({ row: second, decision: record({ decision_id: 'dec-00003', state: 'OVERRIDE_ACTIVE' }), checks_decision_id: 'dec-00001' });
    expect(step(view, 'policy').text).toContain('The rules that applied are in dec-00001.');
    expect(step(view, 'policy').text).not.toContain('dec-00002');
    expect(step(view, 'policy').time).toBe('2026-12-25T09:00:02Z');
    expect(step(view, 'person').time).toBe('2026-12-25T09:20:00Z');
    expect(step(detail({ row: second, decision: record({ decision_id: 'dec-00003' }), checks_decision_id: null }), 'policy').text).not.toContain('The rules that applied are in');
  });

  it('dates the units of an approval at the signature, and any other choice at the decision', () => {
    const approved = row({ override_type: 'ASSIGN_RESOURCES', override_by: 'rev-1', override_reason: 'x', decided_at: '2026-12-25T09:05:00Z' });
    expect(step(detail({ row: approved }), 'units').time).toBe('2026-12-25T09:05:00Z');
    expect(step(detail(), 'units').time).toBe('2026-12-25T09:00:02Z');
  });

  it('flags a break-glass signature', () => {
    const view = detail({
      row: row({ override_type: 'CHANGE_PRIORITY', override_by: 'mgr-1', override_reason: 'x' }),
      decision: record({ override: { operator_id: 'mgr-1', override_type: 'CHANGE_PRIORITY', reason: 'x', timestamp: 't', previous_state: 'HOLD_FOR_HUMAN', previous_priority: 'HIGH', break_glass: true, impact_tier: 'BREAK_GLASS' } }),
    });
    expect(step(view, 'person').note).toEqual({ tone: 'amber', word: 'Break-glass' });
  });

  it('writes the check counts the same way for the case panel', () => {
    expect(checkSummary([{ result: 'passed' }, { result: 'review' }, { result: 'review' }])).toBe('1 passed, 2 need review, 0 failed, 0 not applicable.');
  });

  it('counts the stored checks by result', () => {
    expect(step(detail(), 'checks').text).toBe('1 passed, 1 needs review, 1 failed, 1 not applicable.');
    expect(step(detail(), 'checks').note).toEqual({ tone: 'red', word: 'Failed' });
    expect(step(detail({ checks: [] }), 'checks').text).toBe('No checks are stored for this record.');
  });

  it('shows what is missing as missing and never throws', () => {
    const view = detail({ incident: null, reports: [], decision: record({ laya: null, unit_review: null, signals: undefined as never }), checks: [], trip: [] });
    expect(() => traceSteps(view)).not.toThrow();
    expect(step(view, 'report').text).toBe('No report is stored for this record.');
    expect(step(view, 'laya').text).toBe('No advice is stored for this decision.');
    expect(step(view, 'classifier').text).toBe('No classifier answer is stored for this decision.');
    expect(step(view, 'report').note).toEqual({ tone: 'grey', word: 'No data' });
  });

  it('shows a report that could not be read as the server sends it: no incident, a stored error', () => {
    const unreadable = row({ incident_type: null, zone: null, state: 'REJECTED_INPUT', policy_result: 'rejected' });
    const view = detail({
      row: unreadable,
      incident: null,
      reports: [],
      validations: [{ event_id: 'e1', validation_status: 'hard_rejected', hard_errors: [{ severity: 'hard', code: 'missing_field', message: 'x' }], soft_warnings: [] }],
      decision: record({ state: 'REJECTED_INPUT' }),
    });
    expect(step(view, 'report')).toMatchObject({ stored: 'missing_field', note: { tone: 'red', word: 'Not used' } });
    expect(step(view, 'report').text).toContain('could not be read');
    expect(traceSteps(view).map((item) => item.text).join(' ')).not.toMatch(/Fire|north/);
  });

  it('does not show the type, place or time of an incident that is marked unreadable', () => {
    const view = detail({ incident: { incident_id: 'inc-00001', incident_type: 'fire', zone: 'north', validation_status: 'hard_rejected', source_ids: [], report_count: 0 } as never, reports: [] });
    const text = traceSteps(view).map((item) => item.text).join(' ');
    expect(step(view, 'report').text).toContain('could not be read');
    expect(text).not.toMatch(/Fire|north/);
  });

  it('leaves out the placeholder priority of a rejected report and of a missing severity answer', () => {
    const rejected = detail({ row: row({ policy_result: 'rejected', state: 'REJECTED_INPUT' }), decision: record({ state: 'REJECTED_INPUT', priority: 'LOW' }) });
    expect(step(rejected, 'policy').text).toBe('Report not used.');
    const noSeverity = detail({ decision: record({ signals: { severity: { status: 'error' }, traffic: { status: 'ok' }, data_quality: { data_quality_score: 1, anomaly: false, reasons: [] }, situational_anomaly: false } as never }) });
    expect(step(noSeverity, 'policy').text).toBe('Held for a person.');
    expect(step(detail(), 'policy').text).toBe('Held for a person. Priority high.');
  });

  it('says that the models did not run on a rejected report', () => {
    const view = detail({ decision: record({ state: 'REJECTED_INPUT', signals: { severity: { status: 'invalid_input' }, traffic: { status: 'invalid_input' }, data_quality: { data_quality_score: 0, anomaly: true, reasons: [] }, situational_anomaly: false }, laya: null }) });
    expect(step(view, 'classifier')).toMatchObject({ text: 'Did not run. The report failed the input checks.', note: { tone: 'grey', word: 'Did not run' } });
  });

  it('explains the Laya score only in mock mode', () => {
    expect(step(detail(), 'laya').text).toContain('Laya mode when stored: mock. In this demonstration mode the score is a fixed test value.');
    expect(step(detail({ row: row({ laya_mode: 'live' }) }), 'laya').text).toContain('Laya mode when stored: live.');
    expect(step(detail({ row: row({ laya_mode: 'live' }) }), 'laya').text).not.toContain('fixed test value');
  });

  it('reports what the reports disagree about, without calling either false', () => {
    const reasons = ['conflicting_injury_count'];
    const view = detail({
      reports: [report('r1'), report('r2', { source_id: 'source-r2', reported_attributes: { severity: 'severe', injuries_reported: 5 } })],
      decision: record({ signals: { severity: { status: 'ok', prediction: 'HIGH', confidence: 0.8 }, traffic: { status: 'ok' }, data_quality: { data_quality_score: 0.5, anomaly: true, reasons }, situational_anomaly: false } }),
    });
    expect(step(view, 'joined').text).toContain('The case now has 2 reports from source-r1 and source-r2, joined into one case. Some may have come after this decision.');
    expect(step(view, 'joined').text).toContain('disagree about the injuries. Neither is treated as false.');
    expect(step(detail(), 'joined').text).toContain('The case has one report so far. No second source confirms it.');
  });

  it('does not say "more" about refused reports when no report was accepted', () => {
    const refused = { event_id: 'e1', validation_status: 'hard_rejected', hard_errors: [{ severity: 'hard', code: 'c', message: 'm' }], soft_warnings: [] };
    const none = detail({ incident: null, reports: [], validations: [refused] as never });
    expect(step(none, 'joined').text).toContain('1 report failed the input checks and is not shown.');
    expect(step(none, 'joined').text).not.toContain('more report');
    const some = detail({ validations: [refused] as never });
    expect(step(some, 'joined').text).toContain('1 more report failed the input checks and is not shown.');
  });

  it('keeps the units step true for a case without a comparison and for one with it', () => {
    const rejected = detail({ row: row({ policy_result: 'rejected', state: 'REJECTED_INPUT' }), decision: record({ state: 'REJECTED_INPUT' }) });
    expect(step(rejected, 'units').text).toContain('failed the input checks');
    const chosen = detail({
      row: row({ unit_ids: ['fire-01'], policy_result: 'allowed', state: 'AUTO_APPROVED' }),
      decision: record({
        state: 'AUTO_APPROVED',
        unit_review: {
          ranking: 'road_time',
          position_source: 'simulation',
          unavailable_types: [],
          units: [
            { resource_id: 'fire-01', type: 'fire_truck', zone: 'north', status: 'available', selected: true, reason_code: 'selected_fastest', reason: 'Selected: shortest estimated road time, 4.2 min.', estimated_travel_s: 252 },
            { resource_id: 'fire-02', type: 'fire_truck', zone: 'south', status: 'available', selected: false, reason_code: 'slower', reason: 'Not selected: slower.', estimated_travel_s: 400 },
          ],
        },
      }),
    });
    expect(step(chosen, 'units')).toMatchObject({ stored: 'FIRE-01' });
    expect(step(chosen, 'units').text).toBe('Looked at 2 units. Chosen: FIRE-01. The chosen fire truck has the shortest estimated road time among the free units of its type that have an estimate.');
  });

  it('ends with how the case ended, and who closed it when the audit says so', () => {
    expect(step(detail({ row: row({ case_state: 'unfinished' }) }), 'outcome').text).toBe('Not finished. The run ended first');
    const closed = detail({
      row: row({ case_state: 'closed', closed_how: 'closed_by_person' }),
      closed_at: '2026-12-25T09:30:00Z',
      audit: [{ action: 'INCIDENT_RESOLVED', actor: 'op-lina' }] as never,
    });
    expect(step(closed, 'outcome')).toMatchObject({ text: 'Closed by a person', actor: 'op-lina', time: '2026-12-25T09:30:00Z' });
    const responded = detail({ row: row({ case_state: 'closed', closed_how: 'responded' }), trip: [{ sequence: 1, phase: 'travelling' }, { sequence: 2, phase: 'arrived' }] as never });
    expect(step(responded, 'outcome').text).toBe('Closed after the response. 2 simulated trip steps are stored, the last is arrived.');
  });

  it('never says that the AI decided and never ranks anything as best or optimal', () => {
    const text = traceSteps(detail()).map((item) => `${item.title} ${item.actor} ${item.text}`).join(' ');
    expect(text).not.toMatch(/AI decided|optimal|best/i);
  });
});

describe('moving between the records of one case', () => {
  it('lists every record of the case and marks the one that is open', () => {
    const second = row({ uid: 'run1.dec-00002', decision_id: 'dec-00002', override_type: 'DISMISS_INCIDENT', override_by: 'rev-amina' });
    const view = detail({ case_rows: [row(), second], row: second });
    expect(otherRecords(view)).toEqual([
      { uid: 'run1.dec-00001', decisionId: 'dec-00001', what: 'Held for a person', current: false },
      { uid: 'run1.dec-00002', decisionId: 'dec-00002', what: 'Rejected and closed', current: true },
    ]);
  });

  it('writes one line for the picker, and marks a person\'s change and an earlier run', () => {
    expect(recordLabel(row())).toBe('dec-00001: Fire, north');
    expect(recordLabel(row({ override_type: 'ASSIGN_RESOURCES' }))).toBe('dec-00001: Fire, north (a person\'s change)');
    expect(recordLabel(row({ current_run: false }))).toBe('dec-00001: Fire, north (earlier run)');
    expect(recordLabel(row({ incident_type: null, zone: null }))).toBe('dec-00001: unreadable report');
  });
});
