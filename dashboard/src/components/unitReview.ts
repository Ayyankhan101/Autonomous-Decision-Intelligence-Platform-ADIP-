import type { DecisionRecord, UnitAssessment, UnitReview } from '../types/api';

export interface UnitReviewView {
  note: string | null;
  basis: string | null;
  /** Backend sentence: what Laya recommended and what the policy table used instead. */
  substitution: string | null;
  units: UnitAssessment[];
  shortages: string[];
}

function rankingBasis(review: UnitReview): string | null {
  switch (review.ranking) {
    case 'road_time': {
      const positions = review.position_source === 'simulation'
        ? 'simulated unit positions'
        : 'station and report coordinates';
      return `Ranked by estimated road time · OSRM/OpenStreetMap · free-flow, no live traffic · ${positions}`;
    }
    case 'zone_then_id':
      return review.fallback_reason
        ? `Ranked by zone, then unit ID. ${review.fallback_reason}`
        : 'Ranked by zone, then unit ID';
    case 'eco_score':
      return 'Ranked by eco score';
    default:
      return null;
  }
}

export function unitReviewView(decision: DecisionRecord): UnitReviewView {
  const review = decision.unit_review;
  if (!review) {
    const note = decision.state === 'HOLD_FOR_HUMAN'
      ? 'Not evaluated: awaiting human review.'
      : 'Unit selection was not evaluated for this decision.';
    return { note, basis: null, substitution: null, units: [], shortages: [] };
  }
  return {
    note: null,
    basis: rankingBasis(review),
    substitution: review.type_substitution ?? null,
    units: [...review.units].sort((a, b) => Number(b.selected) - Number(a.selected)),
    shortages: review.unavailable_types.map((type) => `No ${type.replaceAll('_', ' ')} available`),
  };
}
