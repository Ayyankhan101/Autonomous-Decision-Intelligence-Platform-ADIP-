import { describe, expect, it } from 'vitest';
import { chooseDefaultIncidentId } from './incidents';

const incidents = [
  { incident_id: 'old-open', lifecycle: 'active' },
  { incident_id: 'closed', lifecycle: 'resolved' },
  { incident_id: 'new-open', lifecycle: 'detected' },
] as const;

describe('chooseDefaultIncidentId', () => {
  it('keeps the selected incident while it is open', () => {
    expect(chooseDefaultIncidentId([...incidents], 'old-open')).toBe('old-open');
  });

  it('selects the newest open incident if there is no open selection', () => {
    expect(chooseDefaultIncidentId([...incidents], null)).toBe('new-open');
    expect(chooseDefaultIncidentId([...incidents], 'closed')).toBe('new-open');
  });

  it('keeps a closed incident while a person reads its record', () => {
    expect(chooseDefaultIncidentId([...incidents], 'closed', 'closed')).toBe('closed');
    // The record of another incident does not protect this selection, and a reset removes it.
    expect(chooseDefaultIncidentId([...incidents], 'closed', 'other')).toBe('new-open');
    expect(chooseDefaultIncidentId([...incidents], 'gone', 'gone')).toBe('new-open');
  });

  it('falls back to the latest historical incident when all are resolved', () => {
    expect(chooseDefaultIncidentId([
      { incident_id: 'first', lifecycle: 'resolved' },
      { incident_id: 'last', lifecycle: 'resolved' },
    ], null)).toBe('last');
  });

  it('returns null when there are no incidents', () => {
    expect(chooseDefaultIncidentId([], null)).toBeNull();
  });
});
