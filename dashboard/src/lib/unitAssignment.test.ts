import { describe, expect, it } from 'vitest';
import { deployedIncidentId, isDeployed } from './unitAssignment';

describe('isDeployed', () => {
  it('counts assigned and busy units only', () => {
    expect(isDeployed({ status: 'assigned' })).toBe(true);
    expect(isDeployed({ status: 'busy' })).toBe(true);
    expect(isDeployed({ status: 'available' })).toBe(false);
    expect(isDeployed({ status: 'offline' })).toBe(false);
  });
});

describe('deployedIncidentId', () => {
  it('prefers the pool record over decision history', () => {
    expect(
      deployedIncidentId({ status: 'assigned', assigned_incident_id: 'INC-2' }, 'INC-1'),
    ).toBe('INC-2');
  });

  it('falls back to the decision history for a deployed unit with no pool link', () => {
    expect(deployedIncidentId({ status: 'busy', assigned_incident_id: null }, 'INC-1')).toBe(
      'INC-1',
    );
  });

  it('ignores decision history for a released unit', () => {
    expect(
      deployedIncidentId({ status: 'available', assigned_incident_id: null }, 'INC-1'),
    ).toBeUndefined();
  });

  it('returns nothing for a deployed unit with no known incident', () => {
    expect(deployedIncidentId({ status: 'assigned' }, undefined)).toBeUndefined();
  });
});
