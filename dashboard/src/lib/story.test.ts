import { expect, it } from 'vitest';
import { differences } from './story';
import type { DecisionRecord, WhatIfResult } from '../types/api';

const baseline = {
  incident_id: 'i',
  state: 'AUTO_APPROVED',
  priority: 'HIGH',
  recommended_resources: ['fire_truck'],
  overall_confidence: 0,
} as DecisionRecord;
const sandbox = {
  sandbox_id: 'example',
  scenario: 'remove_one_ambulance',
  dry_run: true,
  laya_mode: 'mock',
  decision: baseline,
  audit_written: false,
  live_state_mutated: false,
} satisfies WhatIfResult;

it('keeps a zero score and compares recommendations rather than fleet counts', () => {
  const lines = differences(baseline, sandbox);
  expect(lines).toContain('Recommended response stayed the same (fire truck).');
  expect(lines).toContain('Confidence was unchanged.');
});
it('does not infer confidence or isolation from missing evidence', () => {
  const text = differences(
    { ...baseline, overall_confidence: null },
    { ...sandbox, audit_written: true },
  ).join(' ');
  expect(text).toContain('Confidence could not be compared.');
  expect(text).toContain('Isolation could not be confirmed.');
});
it('does not compare two different emergencies even if IDs coincide', () => {
  expect(
    differences(baseline, { ...sandbox, scenario: 'second_emergency' }).join(
      ' ',
    ),
  ).toContain('No matching baseline');
  expect(
    differences({ ...baseline, incident_id: 'other' }, sandbox).join(' '),
  ).not.toContain('stayed the same');
});
it('distinguishes new review from unchanged review', () => {
  const held = { ...baseline, state: 'HOLD_FOR_HUMAN' as const };
  expect(differences(baseline, { ...sandbox, decision: held })).toContain(
    'Review became necessary.',
  );
  expect(differences(held, { ...sandbox, decision: held })).toContain(
    'Review is still required.',
  );
});
