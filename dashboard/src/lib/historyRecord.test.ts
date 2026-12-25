import { describe, expect, it } from 'vitest';
import type { DecisionRecord, IncidentRecord, IncidentReport } from '../types/api';
import type { HistoryDetail, HistoryRow, TripEvent } from '../types/history';
import { arrivedAfter, auditNote, checksNote, layaModeOf, stamp, timelineOf, trustAuditUrl, unreadableCase } from './historyRecord';

const row = (over: Partial<HistoryRow> = {}): HistoryRow => ({
  uid: 'r1.dec-1',
  run: 'r1',
  current_run: true,
  decision_id: 'dec-1',
  incident_id: 'inc-1',
  recorded_at: '2026-12-25T09:00:00Z',
  decided_at: '2026-09-27T10:00:10Z',
  origin: 'demo',
  laya_mode: 'mock',
  incident_type: 'fire',
  zone: 'north',
  state: 'AUTO_APPROVED',
  priority: 'HIGH',
  policy_result: 'allowed',
  laya_status: 'ok',
  laya_priority: 'HIGH',
  laya_needs_human: false,
  override_type: null,
  override_by: null,
  override_reason: null,
  unit_ids: ['fire-01'],
  supersedes: null,
  latest: true,
  case_state: 'closed',
  closed_how: 'responded',
  ...over,
});

const report = (id: string, time: string, source = 'citizen-1'): IncidentReport => ({
  event_id: id,
  source_id: source,
  incident_type: 'fire',
  simulated_time: time,
  location: { zone: 'north', lat: 34, lon: 71.5, road_segment_id: 'r-1' },
  reported_attributes: {},
});

const trip = (sequence: number, time: string, phase: string): TripEvent => ({
  sequence,
  time,
  resource_id: 'fire-01',
  decision_id: 'dec-1',
  phase,
  previous: null,
});

const incident = (over: Partial<IncidentRecord> = {}): IncidentRecord =>
  ({
    incident_id: 'inc-1',
    incident_type: 'fire',
    zone: 'north',
    validation_status: 'valid',
    first_seen_simulated: '2026-09-27T10:00:00Z',
    latest_simulated: '2026-09-27T10:05:00Z',
    source_ids: ['citizen-1'],
    report_count: 1,
    ...over,
  }) as IncidentRecord;

const detail = (over: Partial<HistoryDetail> = {}): HistoryDetail => ({
  row: row(),
  decision: { decision_id: 'dec-1' } as DecisionRecord,
  incident: incident(),
  reports: [report('e1', '2026-09-27T10:00:00Z')],
  validations: [],
  checks: [],
  checks_decision_id: 'dec-1',
  trip: [],
  case_rows: [row()],
  closed_at: null,
  audit: [],
  audit_available: true,
  ...over,
});

describe('timeline', () => {
  it('puts the report, the decision, the trip and the close in simulated-time order', () => {
    const items = timelineOf(
      detail({
        trip: [trip(3, '2026-09-27T10:04:00Z', 'arrived'), trip(2, '2026-09-27T10:01:00Z', 'travelling')],
        closed_at: '2026-09-27T10:05:00Z',
      }),
    );
    expect(items.map((item) => item.kind)).toEqual(['report', 'decision', 'trip', 'trip', 'close']);
    expect(items.map((item) => item.text)).toEqual([
      'Fire report from citizen-1',
      'Policy decided: Allowed',
      'FIRE-01 is on its way',
      'FIRE-01 has arrived',
      'Closed after the response',
    ]);
  });

  it('compares times as dates, whatever way the backend wrote them', () => {
    const items = timelineOf(
      detail({
        reports: [report('e1', '2026-09-27T10:00:00+00:00')],
        case_rows: [row({ decided_at: '2026-09-27T09:59:59.500000Z' })],
      }),
    );
    expect(items.map((item) => item.kind)).toEqual(['decision', 'report']);
  });

  it('breaks a tie the same way every time: report, decision, signature, trip step, close', () => {
    const at = '2026-09-27T10:00:00Z';
    const items = timelineOf(
      detail({
        reports: [report('e1', at)],
        case_rows: [
          row({ decided_at: at }),
          row({ uid: 'r1.dec-2', decision_id: 'dec-2', decided_at: at, override_type: 'ASSIGN_RESOURCES', override_by: 'sara' }),
        ],
        trip: [trip(2, at, 'returning'), trip(1, at, 'resolved')],
        closed_at: at,
      }),
    );
    expect(items.map((item) => item.kind)).toEqual(['report', 'decision', 'override', 'trip', 'trip', 'close']);
    expect(items.filter((item) => item.kind === 'trip').map((item) => item.text)).toEqual([
      'FIRE-01 finished the response',
      'FIRE-01 is returning to its station',
    ]);
  });

  it('shows a signature at the time it was signed, with its name, and marks the open record', () => {
    const signed = row({
      uid: 'r1.dec-2',
      decision_id: 'dec-2',
      decided_at: '2026-09-27T10:02:00Z',
      override_type: 'ASSIGN_RESOURCES',
      override_by: 'sara',
      policy_result: 'held',
    });
    const items = timelineOf(detail({ row: signed, case_rows: [row({ policy_result: 'held' }), signed] }));
    const person = items.find((item) => item.kind === 'override');
    expect(person).toMatchObject({ text: 'Approved a response', here: true });
    expect(person?.detail).toContain('Signed by sara');
    expect(items.find((item) => item.kind === 'decision')?.here).toBe(false);
  });

  it('keeps trip steps that come after the close, and gives an unknown phase in plain words', () => {
    const items = timelineOf(
      detail({
        trip: [trip(1, '2026-09-27T10:06:00Z', 'released'), trip(2, '2026-09-27T10:07:00Z', 'on_the_moon')],
        closed_at: '2026-09-27T10:05:00Z',
      }),
    );
    expect(items.slice(-3).map((item) => item.text)).toEqual(['Closed after the response', 'FIRE-01 is free again', 'FIRE-01 on the moon']);
  });

  it('has no close for a case that is open or was left unfinished', () => {
    const items = timelineOf(detail({ row: row({ case_state: 'unfinished', closed_how: null }), closed_at: null }));
    expect(items.some((item) => item.kind === 'close')).toBe(false);
  });

  it('does not show the filler type and time of a report that could not be read', () => {
    const items = timelineOf(
      detail({
        incident: incident({ validation_status: 'hard_rejected', source_ids: [], first_seen_simulated: '2000-01-01T00:00:00Z' }),
        reports: [],
        case_rows: [row({ decided_at: '2026-09-27T10:00:10Z', policy_result: 'rejected' })],
      }),
    );
    expect(items[0]).toMatchObject({ kind: 'report', text: 'Unreadable report received', time: '2026-09-27T10:00:10Z' });
    expect(items[0].detail).toMatch(/not known/);
  });

  it('shows no report line when the stored case has no report', () => {
    const items = timelineOf(detail({ incident: null, reports: [] }));
    expect(items.map((item) => item.kind)).toEqual(['decision']);
  });

  it('works from the open record alone when the case rows are missing', () => {
    expect(timelineOf(detail({ case_rows: [] })).filter((item) => item.kind === 'decision')).toHaveLength(1);
  });
});

describe('what the record page says about its parts', () => {
  it('marks a report that came after the record', () => {
    expect(arrivedAfter(report('e2', '2026-09-27T10:00:11Z'), '2026-09-27T10:00:10Z')).toBe(true);
    expect(arrivedAfter(report('e2', '2026-09-27T10:00:10Z'), '2026-09-27T10:00:10Z')).toBe(false);
    expect(arrivedAfter(report('e2', 'not a time'), '2026-09-27T10:00:10Z')).toBe(false);
  });

  it('says which decision the checks belong to when it is not the open one', () => {
    expect(checksNote(detail({ checks: [{ id: 'a' } as never] }))).toEqual({ heading: null, empty: null });
    const signed = detail({ row: row({ override_type: 'DISMISS_INCIDENT' }), checks_decision_id: 'dec-0', checks: [{ id: 'a' } as never] });
    expect(checksNote(signed).heading).toBe('Checks of dec-0. A signed override runs no checks of its own.');
    const none = detail({ checks_decision_id: null, checks: [] });
    expect(checksNote(none).empty).toBe('No checks were stored for this record.');
    const noneSigned = detail({ row: row({ override_type: 'DISMISS_INCIDENT' }), checks_decision_id: null, checks: [] });
    expect(checksNote(noneSigned).empty).toBe('A signed override runs no checks, and no earlier policy decision was found.');
  });

  it('says when the audit file is not the one that this run wrote to', () => {
    expect(auditNote(detail({ audit_available: false }))).toBe(
      'The newest audit record of this run was not found, or the file could not be read. It may be another file, or records may have been changed or removed.',
    );
    expect(auditNote(detail({ audit_available: true, audit: [] }))).toMatch(/No audit entry/);
    expect(auditNote(detail({ audit: [{} as never] }))).toBeNull();
  });

  it('writes a time with its date and its zone, because runs are days apart', () => {
    expect(stamp('2026-09-27T10:00:10.250000Z')).toBe('2026-09-27 10:00:10 UTC');
  });
});

describe('link to Trust & Audit', () => {
  it('opens the trace of the same record and leaves this page\'s own address parts behind', () => {
    const here = 'http://127.0.0.1:8200/dashboard?view=history&tab=reports&record=r1.dec-1&case=inc-9#top';
    expect(trustAuditUrl(here, 'r2.dec-3')).toBe('/dashboard?view=audit&tab=trace&record=r2.dec-3#top');
  });

  it('keeps an id with odd characters in one piece', () => {
    expect(trustAuditUrl('http://x/dashboard?view=history', 'r 1&2')).toBe('/dashboard?view=audit&tab=trace&record=r+1%262');
  });
});

describe('the mode of Laya', () => {
  it('is the mode when the record was stored, for a record that policy made', () => {
    expect(layaModeOf(detail({ row: row({ laya_mode: 'mock' }) }))).toBe('mock');
  });

  it('is the mode of the decision that a signature follows, because Laya answered then and not at the signing', () => {
    const policy = row({ decision_id: 'dec-1', laya_mode: 'live' });
    const signed = row({ uid: 'r1.dec-2', decision_id: 'dec-2', override_type: 'ASSIGN_RESOURCES', laya_mode: 'mock' });
    expect(layaModeOf(detail({ row: signed, case_rows: [policy, signed], checks_decision_id: 'dec-1' }))).toBe('live');
  });

  it('is not known for a signature whose policy decision was not found', () => {
    const signed = row({ override_type: 'ASSIGN_RESOURCES', laya_mode: 'mock' });
    expect(layaModeOf(detail({ row: signed, case_rows: [signed], checks_decision_id: null }))).toBeNull();
  });
});

describe('a report that could not be read, as the backend really sends it', () => {
  // With missing fields or values out of range the backend sends no incident and no report, only the refusals.
  const refused = {
    event_id: 'e9',
    validation_status: 'hard_rejected' as const,
    hard_errors: [{ severity: 'hard' as const, code: 'missing_source', message: 'source_id is required' }],
    soft_warnings: [],
  };
  const real = () => detail({ incident: null, reports: [], validations: [refused], case_rows: [row({ policy_result: 'rejected', decided_at: '2026-09-27T10:00:10Z' })] });

  it('is told apart from a case that simply has no stored report', () => {
    expect(unreadableCase(real())).toBe(true);
    expect(unreadableCase(detail({ incident: null, reports: [], validations: [] }))).toBe(false);
    expect(unreadableCase(detail())).toBe(false);
    expect(unreadableCase(detail({ incident: incident({ validation_status: 'hard_rejected', source_ids: [] }) }))).toBe(true);
  });

  it('has an "Unreadable report received" step', () => {
    const [first] = timelineOf(real());
    expect(first).toMatchObject({ kind: 'report', text: 'Unreadable report received', time: '2026-09-27T10:00:10Z' });
  });
});

describe('equal times', () => {
  it('keep the order of the backend when a policy decision follows a signature', () => {
    const at = '2026-09-27T10:00:01Z';
    const one = row({ uid: 'r1.dec-1', decision_id: 'dec-1', decided_at: at });
    const two = row({ uid: 'r1.dec-2', decision_id: 'dec-2', decided_at: at, override_type: 'ASSIGN_RESOURCES', override_by: 'sara' });
    const three = row({ uid: 'r1.dec-3', decision_id: 'dec-3', decided_at: at });
    const items = timelineOf(detail({ reports: [], case_rows: [one, two, three] }));
    expect(items.map((item) => item.key)).toEqual(['row:r1.dec-1', 'row:r1.dec-2', 'row:r1.dec-3']);
  });
});
