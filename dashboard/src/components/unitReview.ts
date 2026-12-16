import type { DecisionRecord, UnitAssessment } from '../types/api';

export interface UnitReviewView {
  note: string | null;
  units: UnitAssessment[];
  shortages: string[];
}

export function unitReviewView(decision: DecisionRecord): UnitReviewView {
  const review = decision.unit_review;
  if (!review) {
    const note = decision.state === 'HOLD_FOR_HUMAN'
      ? 'Not evaluated: awaiting human review.'
      : 'Unit selection was not evaluated for this decision.';
    return { note, units: [], shortages: [] };
  }
  return {
    note: null,
    units: [...review.units].sort((a, b) => Number(b.selected) - Number(a.selected)),
    shortages: review.unavailable_types.map((type) => `No ${type.replaceAll('_', ' ')} available`),
  };
}
