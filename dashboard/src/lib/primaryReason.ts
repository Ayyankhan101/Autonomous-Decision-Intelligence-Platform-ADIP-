import type { DecisionRecord } from '../types/api';

const OUTSIDE_AREA_RULE = 'R-LOCATION-OUTSIDE-SERVICE-AREA-01';

/**
 * The one reason a short caption should show. The backend lists reasons in the order its checks
 * ran, so for a held case the first sentence can be a model-signal note while the reason a person
 * must act on (the report is outside the service area) comes later. Text stays the backend's own.
 */
export function primaryReason(decision: Pick<DecisionRecord, 'matched_rules' | 'reasons'>): string | null {
  const reasons = decision.reasons ?? [];
  if (decision.matched_rules?.includes(OUTSIDE_AREA_RULE)) {
    // Two wordings of the same rule: far from the service centre, or far from the stated zone's centroid.
    const area = reasons.find((reason) => /service radius|centroid of its stated zone/i.test(reason));
    if (area) return area;
  }
  return reasons[0] ?? null;
}
