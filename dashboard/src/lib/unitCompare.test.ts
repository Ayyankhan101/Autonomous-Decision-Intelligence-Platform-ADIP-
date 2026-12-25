import { expect, test } from 'vitest';
import type { DecisionRecord, UnitAssessment, UnitReview } from '../types/api';
import { unitComparison } from './unitCompare';

const unit = (resource_id: string, fields: Partial<UnitAssessment> = {}): UnitAssessment => ({
  resource_id,
  type: 'ambulance',
  zone: 'north',
  status: 'available',
  selected: false,
  reason_code: 'slower',
  reason: 'Not selected: estimated 6.0 min, longer than amb-01 at 4.2 min.',
  estimated_travel_s: 360,
  ...fields,
});
const chosen = (resource_id: string, fields: Partial<UnitAssessment> = {}) =>
  unit(resource_id, {
    selected: true,
    reason_code: 'selected_fastest',
    reason: 'Selected: shortest estimated road time, 4.2 min.',
    estimated_travel_s: 252,
    ...fields,
  });
const decision = (fields: Partial<DecisionRecord>) => fields as DecisionRecord;
const review = (fields: Partial<UnitReview>): UnitReview => ({ units: [], unavailable_types: [], ...fields });
const withReview = (fields: Partial<UnitReview>, state: DecisionRecord['state'] = 'AUTO_APPROVED') =>
  decision({ state, unit_review: review(fields) });

test('a road-time comparison lists units with time, source, choice and the stored reason', () => {
  const view = unitComparison(
    withReview({
      ranking: 'road_time',
      position_source: 'simulation',
      units: [unit('amb-02'), chosen('amb-01'), unit('amb-03', { status: 'busy', estimated_travel_s: null, reason: 'Not available: busy.' })],
    }),
  );
  expect(view.why).toBeNull();
  expect(view.showTime).toBe(true);
  expect(view.rows.map((row) => row.label)).toEqual(['AMB-01', 'AMB-02', 'AMB-03']);
  expect(view.rows[0]).toMatchObject({ chosen: true, time: '4.2 min', status: 'Free', reason: 'Selected: shortest estimated road time, 4.2 min.' });
  expect(view.rows[1]).toMatchObject({ chosen: false, time: '6.0 min' });
  expect(view.rows[2]).toMatchObject({ chosen: false, time: 'Not free', status: 'Busy', reason: 'Not available: busy.' });
  expect(view.ranking).toBe('Units of the chosen type (ambulance) were ordered by estimated road time.');
  expect(view.source).toBe('Estimated road time: OSRM/OpenStreetMap, free-flow, no live traffic, from simulated unit positions.');
  expect(view.claim).toBe('The chosen ambulance has the shortest estimated road time among the free units of its type that have an estimate.');
  expect(view.limits).toBe('Unit positions and availability are simulated.');
});

test('the source names where the positions came from, and says nothing when the record does not', () => {
  const sourceOf = (position_source: UnitReview['position_source']) =>
    unitComparison(withReview({ ranking: 'road_time', position_source, units: [chosen('amb-01')] })).source;
  expect(sourceOf('station_and_report')).toBe('Estimated road time: OSRM/OpenStreetMap, free-flow, no live traffic, from station and report coordinates.');
  expect(sourceOf(null)).toBe('Estimated road time: OSRM/OpenStreetMap, free-flow, no live traffic.');
});

test('a free unit without an estimate says so', () => {
  const view = unitComparison(
    withReview({ ranking: 'road_time', units: [chosen('amb-01'), unit('amb-02', { estimated_travel_s: null, reason_code: 'no_route_estimate' })] }),
  );
  expect(view.rows[1].time).toBe('No estimate');
});

test('zone and ID ranking has no time column, no source and no road-time claim', () => {
  const view = unitComparison(
    withReview({
      ranking: 'zone_then_id',
      fallback_reason: 'Road routing is not configured.',
      units: [chosen('amb-01', { reason_code: 'selected_same_zone', reason: 'Selected: free unit in the incident\'s zone.', estimated_travel_s: null })],
    }),
  );
  expect(view.showTime).toBe(false);
  expect(view.source).toBeNull();
  expect(view.claim).toBeNull();
  expect(view.ranking).toBe('Units were not ranked by road time. They were ordered by zone, then unit ID. Road routing is not configured.');
});

test('an eco ranking is named as such and makes no road-time claim', () => {
  const view = unitComparison(withReview({ ranking: 'eco_score', units: [chosen('amb-01', { reason_code: 'selected_eco', estimated_travel_s: null })] }));
  expect(view.ranking).toBe('Units were ranked by eco score.');
  expect(view.claim).toBeNull();
  expect(view.showTime).toBe(false);
});

test('the shortest-road-time claim needs a road-time ranking and one chosen unit that the record calls the fastest', () => {
  const claim = (fields: Partial<UnitReview>) => unitComparison(withReview(fields)).claim;
  expect(claim({ ranking: 'road_time', units: [chosen('amb-01', { reason_code: 'operator_override', reason: 'Assigned by operator override.' })] })).toBeNull();
  expect(claim({ ranking: 'road_time', units: [chosen('amb-01'), chosen('amb-02')] })).toBeNull();
  expect(claim({ ranking: 'road_time', units: [unit('amb-01')] })).toBeNull();
  expect(claim({ ranking: null, units: [chosen('amb-01')] })).toBeNull();
  expect(claim({ ranking: 'road_time', units: [chosen('amb-01')] })).toBe('The chosen ambulance has the shortest estimated road time among the free units of its type that have an estimate.');
});

test('a comparison of two unit types names the type that was ranked and makes no shortest claim', () => {
  const police = (id: string) => unit(id, { type: 'police_unit', estimated_travel_s: 120, reason_code: 'type_not_needed', reason: 'Not needed: amb-01 already covers the request.' });
  const view = unitComparison(
    withReview({ ranking: 'road_time', position_source: 'simulation', units: [chosen('amb-01', { estimated_travel_s: 600 }), police('pol-01'), police('pol-02')] }),
  );
  expect(view.ranking).toBe(
    'Units of the chosen type (ambulance) were ordered by estimated road time. Units of other types are listed but were not ranked against them.',
  );
  expect(view.claim).toBeNull();
  expect(`${view.ranking} ${view.claim}`).not.toMatch(/shortest/);
});

test('chosen units of different types are ranked within their own type', () => {
  const view = unitComparison(
    withReview({ ranking: 'road_time', units: [chosen('amb-01'), chosen('pol-01', { type: 'police_unit' })] }),
  );
  expect(view.ranking).toBe('Units were ordered by estimated road time within each type.');
  expect(view.claim).toBeNull();
});

test('a comparison without a ranking still lists the units', () => {
  const view = unitComparison(
    withReview({ ranking: null, units: [unit('amb-01', { reason_code: 'low_priority', reason: 'Free, but policy dispatches no unit for LOW priority.', estimated_travel_s: null })] }),
  );
  expect(view.why).toBeNull();
  expect(view.rows).toHaveLength(1);
  expect(view.ranking).toBeNull();
  expect(view.showTime).toBe(false);
});

test('a held case shows no table and says why', () => {
  const view = unitComparison(decision({ state: 'HOLD_FOR_HUMAN', unit_review: null }));
  expect(view.rows).toEqual([]);
  expect(view.why).toBe('Units were not compared. The case was held for a person, and units are compared after a person approves.');
});

test('every kind of hold says that the case was held, not only the plain hold state', () => {
  const held = 'Units were not compared. The case was held for a person, and units are compared after a person approves.';
  const asked = decision({ state: 'OVERRIDE_ACTIVE', unit_review: null, override: { override_type: 'ESCALATE_TO_HUMAN' } as DecisionRecord['override'] });
  expect(unitComparison(asked).why).toBe(held);
  const failed = decision({ state: 'MODEL_DEGRADED', unit_review: null, matched_rules: ['R-MODEL-FAILURE-HOLD-01'] });
  expect(unitComparison(failed).why).toBe(held);
  const lifted = decision({ state: 'OVERRIDE_ACTIVE', unit_review: null, matched_rules: [], override: { override_type: 'CHANGE_PRIORITY' } as DecisionRecord['override'] });
  expect(unitComparison(lifted).why).toBe('This record has no unit comparison.');
});

test('a rejected report and a record without a comparison each say their own reason', () => {
  expect(unitComparison(decision({ state: 'REJECTED_INPUT' })).why).toBe('Units were not compared. The report failed the input checks, so it was not used.');
  expect(unitComparison(decision({ state: 'AUTO_APPROVED', unit_review: null })).why).toBe('This record has no unit comparison.');
});

test('an empty comparison is not presented as a fleet, and a shortage is still named', () => {
  const view = unitComparison(withReview({ units: [], unavailable_types: ['flood_response_unit'] }, 'CONTENTION_ESCALATION'));
  expect(view.why).toBe('The stored comparison lists no units.');
  expect(view.shortages).toEqual(['No flood response unit available']);
});

test('a chosen unit that is no longer held for the case is marked', () => {
  const record = withReview({ ranking: 'road_time', units: [chosen('amb-01'), unit('amb-02')] });
  expect(unitComparison(record, ['amb-01']).rows.map((row) => row.note)).toEqual([null, null]);
  expect(unitComparison(record, []).rows.map((row) => row.note)).toEqual(['No longer held for this case.', null]);
  expect(unitComparison(record).rows.map((row) => row.note)).toEqual([null, null]);
});

test('a type substitution is passed on as stored', () => {
  const view = unitComparison(withReview({ units: [chosen('amb-01')], type_substitution: 'Laya recommended X. The policy table used Y.' }));
  expect(view.substitution).toBe('Laya recommended X. The policy table used Y.');
});

test('no sentence of the comparison calls a unit or a ranking best or optimal', () => {
  const records = [
    withReview({ ranking: 'road_time', position_source: 'simulation', units: [chosen('amb-01'), unit('amb-02')] }),
    withReview({ ranking: 'zone_then_id', fallback_reason: 'x', units: [chosen('amb-01')] }),
    withReview({ ranking: 'eco_score', units: [chosen('amb-01')] }),
    decision({ state: 'HOLD_FOR_HUMAN' }),
  ];
  for (const record of records) {
    const view = unitComparison(record);
    const text = [view.why, view.ranking, view.source, view.claim, view.limits].join(' ');
    expect(text).not.toMatch(/optimal|best/i);
  }
});
