import { describe, expect, it } from 'vitest';
import type { AuditEntry, IncidentRecord } from '../types/api';
import { sessionAudit } from './timeline';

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
