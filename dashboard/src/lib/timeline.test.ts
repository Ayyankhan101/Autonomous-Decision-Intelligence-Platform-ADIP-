import { describe, expect, it } from 'vitest';
import type { AuditEntry, DecisionRecord, IncidentRecord } from '../types/api';
import { sessionAudit, timelineOf } from './timeline';

const entry = (entry_id: string, incident_id: string | null, action = 'DECISION_EMITTED') =>
  ({ entry_id, incident_id, action }) as AuditEntry;
const incidents = [{ incident_id: 'inc-2' }, { incident_id: 'inc-3' }] as IncidentRecord[];

describe('audit records of this session', () => {
  // The log is newest first and survives a reset, but the simulated clock starts again.
  it('leaves out records from before the reset', () => {
    const log = [
      entry('e6', 'inc-3'),
      entry('e5', null, 'POLICY_POSITION_SWITCHED'),
      entry('e4', 'inc-2'),
      entry('e3', null, 'POLICY_POSITION_SWITCHED'),
      entry('e2', 'inc-1'),
    ];
    expect(sessionAudit(log, incidents).map((item) => item.entry_id)).toEqual(['e6', 'e5', 'e4']);
  });

  it('is empty when nothing in the log belongs to an incident on screen', () => {
    expect(sessionAudit([entry('e2', 'inc-1'), entry('e1', null)], incidents)).toEqual([]);
    expect(sessionAudit([], incidents)).toEqual([]);
  });
});

describe('the timeline of a session', () => {
  const closed = {
    incident_id: 'a',
    incident_type: 'fire',
    zone: 'north',
    lifecycle: 'resolved',
    validation_status: 'valid',
    source_ids: ['s1'],
    first_seen_simulated: '2026-09-27T10:00:00Z',
    latest_simulated: '2026-09-27T10:00:00Z',
  } as IncidentRecord;
  const record = (decision_id: string, more: object = {}) =>
    ({ decision_id, incident_id: 'a', state: 'HOLD_FOR_HUMAN', decision_time_simulated: '2026-09-27T10:01:00Z', assigned_resource_ids: [], ...more }) as unknown as DecisionRecord;
  const signed = record('d2', { state: 'OVERRIDE_ACTIVE', override: { override_type: 'ASSIGN_RESOURCES', timestamp: '2026-09-27T10:05:00Z' } });
  const closing = { action: 'INCIDENT_RESOLVED', incident_id: 'a', decision_id: 'd2', actor: 'op-1', timestamp: '2026-09-27T10:20:00Z' } as AuditEntry;
  const events = (incidents: IncidentRecord[], decisions: DecisionRecord[], auditEntries: AuditEntry[] = []) =>
    timelineOf({ incidents, decisions, auditEntries, state: null }).map(({ time, title }) => [time.slice(11, 16), title]);

  it('shows a signature and a closing at their own times', () => {
    expect(events([closed], [record('d1'), signed], [closing])).toEqual([
      ['10:00', 'fire reported'],
      ['10:01', 'Human review required'],
      ['10:05', 'Override · Human override recorded'],
      ['10:20', 'Closed by op-1'],
    ]);
  });

  it('does not take the closing of an older case with the same id', () => {
    const titles = events([closed], [record('d9')], [closing]).map(([, title]) => title);
    expect(titles).not.toContain('Closed by op-1');
  });

  it('does not show the invented type and time of an unreadable report', () => {
    const shell = { ...closed, lifecycle: 'detected', validation_status: 'hard_rejected', source_ids: [], incident_type: 'accident' } as IncidentRecord;
    expect(events([shell], [record('d1', { state: 'REJECTED_INPUT' })])).toEqual([
      ['10:01', 'Unreadable report received'],
      ['10:01', 'Input rejected'],
    ]);
  });
});
