import { describe, expect, it } from 'vitest';
import type { DecisionRecord, IncidentRecord } from '../types/api';
import { overrideBlock } from './overrideTarget';

const incident = (id: string, lifecycle = 'validated') => ({ incident_id: id, lifecycle }) as IncidentRecord;
const decision = (id: string, incidentId: string, dry_run = false) =>
  ({ decision_id: id, incident_id: incidentId, dry_run }) as DecisionRecord;
const target = decision('dec-1', 'inc-1');

describe('an open override form', () => {
  it('can be signed while its decision is the newest one for that incident', () => {
    expect(overrideBlock(target, [incident('inc-1'), incident('inc-2')], [target, decision('dec-2', 'inc-2')])).toBeNull();
    // A sandbox record never replaces a live decision.
    expect(overrideBlock(target, [incident('inc-1')], [target, decision('dec-3', 'inc-1', true)])).toBeNull();
  });

  it('cannot be signed after the incident closed', () => {
    expect(overrideBlock(target, [incident('inc-1', 'resolved')], [target])).toContain('inc-1 closed');
  });

  it('cannot be signed after a newer decision', () => {
    expect(overrideBlock(target, [incident('inc-1')], [target, decision('dec-2', 'inc-1')])).toContain('newer decision');
  });

  it('cannot be signed when the incident is gone, for example after a reset', () => {
    expect(overrideBlock(target, [], [])).toContain('no longer');
  });});
