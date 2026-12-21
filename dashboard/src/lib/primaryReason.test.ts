import { expect, test } from 'vitest';
import { primaryReason } from './primaryReason';

const outside =
  'Report location (0.0000, 0.0000) is 8314.2 km from the service centre, beyond the 50 km service radius.';

test('an out-of-area hold leads with the service-area sentence, not the model-signal one', () => {
  expect(
    primaryReason({
      matched_rules: ['R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01', 'R-LOCATION-OUTSIDE-SERVICE-AREA-01'],
      reasons: ['Laya suggested CRITICAL, but fewer than two signals crossed.', outside],
    }),
  ).toBe(outside);
});

test('otherwise the first recorded reason is used', () => {
  expect(primaryReason({ matched_rules: [], reasons: ['first', 'second'] })).toBe('first');
});

test('no reasons gives null so the caller can say nothing was recorded', () => {
  expect(primaryReason({ matched_rules: [], reasons: [] })).toBeNull();
});

test('the zone-offset wording of the same rule is found too', () => {
  const zone =
    'Report location is 21.4 km from the centroid of its stated zone (north), beyond the 15 km limit.';
  expect(
    primaryReason({
      matched_rules: ['R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01', 'R-LOCATION-OUTSIDE-SERVICE-AREA-01'],
      reasons: ['Laya suggested CRITICAL, but fewer than two signals crossed.', zone],
    }),
  ).toBe(zone);
});
