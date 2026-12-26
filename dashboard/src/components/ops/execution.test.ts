import { expect, it } from 'vitest';
import type { ExecutionSnapshot, ExecutionUnit } from '../../types/api';
import { executionJourneys } from './journeys';
import { unproject } from './opsData';
import { describeUnit } from './executionText';

const sample: ExecutionUnit = {
  resource_id: 'fire-03',
  category: 'fire_truck',
  incident_id: 'inc-1',
  decision_id: 'dec-1',
  station: [34.008, 71.571],
  position: [34.008, 71.573],
  destination: [34.008, 71.575],
  heading: 90,
  phase: 'travelling',
  route: [
    [34.008, 71.571],
    [34.008, 71.575],
  ],
  progress: 0.5,
  speed_mps: 12,
  remaining_m: 190,
  eta_s: 16,
};
const snapshot: ExecutionSnapshot = {
  session: 1,
  enabled: true,
  speed: 4,
  speed_mps: 12,
  updated_at: '2026-09-27T10:00:08Z',
  response_seconds: { fire: 45, accident: 30, flood: 60, traffic_spike: 25 },
  units: [sample],
  events: [],
};
it('projects the same vehicle position into the 3D scene and back to the map', () => {
  const journey = executionJourneys(snapshot).get(sample.resource_id)!;
  expect(unproject(journey.point!)).toEqual(sample.position);
  expect(journey.track?.total).toBeCloseTo(0.38);
  expect(journey.progress).toBe(0.5);
  expect(journey.duration).toBe(16);
  expect(journey.point?.heading).toBeCloseTo(Math.PI / 2);
});
it('takes the traffic and the other ways from the server, and invents none', () => {
  const way = { route: [...sample.route].reverse(), traffic: [2], distance_m: 380, duration_s: 110 };
  const units = [{ ...sample, traffic: [1], duration_s: 53, alternatives: [way] }];
  const journey = executionJourneys({ ...snapshot, units }).get(sample.resource_id)!;
  expect(journey.traffic).toEqual([1]);
  expect(journey.whole).toBe(53);
  expect(journey.others).toHaveLength(1);
  expect(journey.others![0]).toMatchObject({ traffic: [2], seconds: 110 });
  expect(unproject(journey.others![0].points[0])).toEqual(sample.route[1]);
  const plain = executionJourneys(snapshot).get(sample.resource_id)!;
  expect([plain.traffic, plain.whole, plain.others]).toEqual([[], null, []]);
});
it('never interprets distance or progress as an arrival event', () => {
  expect(describeUnit({ ...sample, progress: 1, remaining_m: 0 })).not.toMatch(
    /arrived/,
  );
  expect(describeUnit({ ...sample, phase: 'arrived' })).toMatch(/arrived/);
  const failed = {
    ...sample,
    phase: 'route_unavailable' as const,
    route: [],
    progress: null,
    eta_s: null,
  };
  expect(
    executionJourneys({ ...snapshot, units: [failed] }).get(failed.resource_id)
      ?.track,
  ).toBeNull();
  expect(describeUnit(failed)).toMatch(/blocked/);
});
it('replaces state on reset instead of merging stale journeys', () => {
  expect(executionJourneys({ ...snapshot, session: 2, units: [] }).size).toBe(
    0,
  );
});
