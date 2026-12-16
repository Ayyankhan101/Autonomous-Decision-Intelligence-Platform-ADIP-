import { expect, test } from 'vitest';
import type { DecisionRecord, UnitAssessment } from '../types/api';
import { unitReviewView } from './unitReview';

const unit = (resource_id: string, selected: boolean): UnitAssessment => ({
  resource_id,
  type: 'ambulance',
  zone: 'north',
  status: 'available',
  selected,
  reason_code: selected ? 'selected_same_zone' : 'other_zone',
  reason: 'why',
});

const decision = (fields: Partial<DecisionRecord>) => fields as DecisionRecord;

test('selected units come first and shortages are named', () => {
  const view = unitReviewView(decision({
    state: 'AUTO_APPROVED',
    unit_review: {
      units: [unit('amb-01', false), unit('amb-02', true)],
      unavailable_types: ['flood_response_unit'],
    },
  }));

  expect(view.note).toBeNull();
  expect(view.units.map((item) => item.resource_id)).toEqual(['amb-02', 'amb-01']);
  expect(view.shortages).toEqual(['No flood response unit available']);
});

test('a held case says units were not evaluated, not that none were suitable', () => {
  const view = unitReviewView(decision({ state: 'HOLD_FOR_HUMAN', unit_review: null }));

  expect(view.note).toBe('Not evaluated: awaiting human review.');
  expect(view.units).toEqual([]);
});

test('a decision without a review is not presented as an empty fleet', () => {
  const view = unitReviewView(decision({ state: 'REJECTED_INPUT' }));

  expect(view.note).toBe('Unit selection was not evaluated for this decision.');
});
