import { describe, expect, it } from 'vitest';
import { chooseDefaultIncidentId, filterOpenIncidents } from './incidents';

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

describe('filterOpenIncidents', () => {
  it('keeps active incidents and excludes resolved history', () => {
    const records = [
      { incident_id: 'active', lifecycle: 'active' },
      { incident_id: 'closed', lifecycle: 'resolved' },
    ] as const;
    expect(filterOpenIncidents([...records]).map((incident) => incident.incident_id)).toEqual(['active']);
  });

  it('treats every lifecycle stage before resolved as open', () => {
    const records = [
      { incident_id: 'a', lifecycle: 'detected' },
      { incident_id: 'b', lifecycle: 'validated' },
      { incident_id: 'c', lifecycle: 'prioritized' },
      { incident_id: 'd', lifecycle: 'resource_assigned' },
      { incident_id: 'e', lifecycle: 'active' },
      { incident_id: 'f', lifecycle: 'resolved' },
    ] as const;
    expect(filterOpenIncidents([...records]).map((incident) => incident.incident_id)).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
    ]);
  });
});
