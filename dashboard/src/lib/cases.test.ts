import { describe, expect, it } from 'vitest';
import type { DecisionRecord, ExecutionSnapshot, IncidentRecord, OverrideType, Resource } from '../types/api';
import { NO_FILTERS, averageTravel, buildCases, compareCases, disagreements, filterCases } from './cases';

const incident = (id: string, more: Partial<IncidentRecord> = {}) =>
  ({
    incident_id: id,
    incident_type: 'fire',
    zone: 'north',
    lifecycle: 'validated',
    validation_status: 'valid',
    first_seen_simulated: '2026-09-27T10:00:00Z',
    latest_simulated: '2026-09-27T10:00:00Z',
    source_ids: ['s1'],
    report_count: 1,
    assigned_resource_ids: [],
    ...more,
  }) as IncidentRecord;
const decision = (id: string, state: DecisionRecord['state'], more: Partial<DecisionRecord> = {}) =>
  ({
    decision_id: 'dec-' + id,
    incident_id: id,
    state,
    priority: 'HIGH',
    dry_run: false,
    matched_rules: [],
    assigned_resource_ids: [],
    signals: { severity: { status: 'ok' }, data_quality: { reasons: [] } },
    ...more,
  }) as unknown as DecisionRecord;
const unit = (id: string, incidentId: string | null, status: Resource['status'] = 'assigned') =>
  ({ resource_id: id, type: 'fire_truck', zone: 'north', status, assigned_incident_id: incidentId }) as Resource;
const execution = (phase: string, more: Partial<ExecutionSnapshot> = {}) =>
  ({
    enabled: true,
    units: [{ resource_id: 'fire-01', incident_id: 'a', phase }],
    events: [],
    ...more,
  }) as unknown as ExecutionSnapshot;
const status = (...args: Parameters<typeof buildCases>) => buildCases(...args)[0].status;

describe('case status', () => {
  it('follows the decision when no unit is held', () => {
    expect(status([incident('a')], [], [])).toBe('assessing');
    expect(status([incident('a')], [decision('a', 'HOLD_FOR_HUMAN')], [])).toBe('held');
    expect(status([incident('a')], [decision('a', 'CONTENTION_ESCALATION')], [])).toBe('shortage');
    expect(status([incident('a')], [decision('a', 'REJECTED_INPUT')], [])).toBe('rejected');
  });

  it('never says a unit is coming when the pool gave it to another incident', () => {
    const stale = incident('a', { assigned_resource_ids: ['fire-01'] });
    const approved = decision('a', 'AUTO_APPROVED', { assigned_resource_ids: ['fire-01'] });
    expect(status([stale], [approved], [unit('fire-01', 'b')])).toBe('no_unit');
    expect(status([stale], [approved], [unit('fire-01', null, 'available')])).toBe('no_unit');
  });

  it('reports movement only for units the pool holds for this case', () => {
    const approved = [decision('a', 'AUTO_APPROVED')];
    const held = [unit('fire-01', 'a')];
    expect(status([incident('a')], approved, held)).toBe('assigned');
    expect(status([incident('a')], approved, held, execution('travelling'))).toBe('travelling');
    expect(status([incident('a')], approved, held, execution('responding'))).toBe('on_scene');
    expect(status([incident('a')], approved, held, execution('travelling', { enabled: false }))).toBe('assigned');
  });

  it('uses the newest live decision and ignores sandbox records', () => {
    const history = [
      decision('a', 'HOLD_FOR_HUMAN'),
      decision('a', 'OVERRIDE_ACTIVE'),
      decision('a', 'CONTENTION_ESCALATION', { dry_run: true }),
    ];
    expect(status([incident('a')], history, [unit('fire-01', 'a')])).toBe('assigned');
  });

  it('is closed once resolved, whatever the last decision said', () => {
    expect(status([incident('a', { lifecycle: 'resolved' })], [decision('a', 'HOLD_FOR_HUMAN')], [])).toBe('closed');
  });
});

describe('case order and filters', () => {
  const cases = buildCases(
    [
      incident('low', { first_seen_simulated: '2026-09-27T10:09:00Z' }),
      incident('held', { zone: 'south' }),
      incident('top'),
      incident('done', { lifecycle: 'resolved' }),
    ],
    [
      decision('low', 'AUTO_APPROVED', { priority: 'LOW' }),
      decision('held', 'HOLD_FOR_HUMAN', { priority: 'MEDIUM' }),
      decision('top', 'AUTO_APPROVED', { priority: 'CRITICAL' }),
      decision('done', 'AUTO_APPROVED'),
    ],
    [unit('u1', 'low'), unit('u2', 'top')],
  );
  const ids = (list: typeof cases) => list.map((item) => item.incident.incident_id);

  it('puts cases that need a person first, then priority', () => {
    expect(ids(cases.filter((c) => c.status !== 'closed').sort(compareCases))).toEqual(['held', 'top', 'low']);
  });

  it('applies every filter together', () => {
    expect(ids(filterCases(cases, NO_FILTERS))).toEqual(['held', 'top', 'low']);
    expect(ids(filterCases(cases, { ...NO_FILTERS, show: 'person' }))).toEqual(['held']);
    expect(ids(filterCases(cases, { ...NO_FILTERS, priority: 'top' }))).toEqual(['top']);
    expect(ids(filterCases(cases, { ...NO_FILTERS, show: 'closed' }))).toEqual(['done']);
    expect(ids(filterCases(cases, { ...NO_FILTERS, show: 'all', zone: 'south' }))).toEqual(['held']);
  });
});

describe('a report that could not be read', () => {
  // The backend fills its record with a fixed type and zone: accident, north.
  const cases = buildCases(
    [incident('real', { incident_type: 'accident' }), incident('bad', { incident_type: 'accident', validation_status: 'hard_rejected', source_ids: [] })],
    [decision('real', 'HOLD_FOR_HUMAN'), decision('bad', 'REJECTED_INPUT')],
    [],
  );
  const ids = (filters: Partial<typeof NO_FILTERS>) => filterCases(cases, { ...NO_FILTERS, ...filters }).map((item) => item.incident.incident_id);

  it('is not found by the filler type and zone on its record', () => {
    expect(ids({ zone: 'north' })).toEqual(['real']);
    expect(ids({ type: 'accident' })).toEqual(['real']);
    expect(ids({ text: 'north' })).toEqual(['real']);
  });

  it('is still in the list, and is found by its ID and its name', () => {
    expect(ids({})).toContain('bad');
    expect(ids({ text: 'bad' })).toEqual(['bad']);
    expect(ids({ text: 'unreadable' })).toEqual(['bad']);
  });
});

describe('the priority of a case', () => {
  const priorityOfCase = (record: ReturnType<typeof decision>) => buildCases([incident('a')], [record], [])[0].priority;
  const severity = (status: string) => ({ severity: { status } }) as never;

  it('is not the filler that policy stores when nobody decided one', () => {
    expect(priorityOfCase(decision('a', 'REJECTED_INPUT', { priority: 'LOW' }))).toBeNull();
    expect(priorityOfCase(decision('a', 'MODEL_DEGRADED', { priority: 'LOW', signals: severity('error') }))).toBeNull();
  });

  it('is kept when only another model failed, and when a person set it', () => {
    expect(priorityOfCase(decision('a', 'MODEL_DEGRADED', { priority: 'HIGH', signals: severity('ok') }))).toBe('HIGH');
    expect(priorityOfCase(decision('a', 'REJECTED_INPUT', { priority: 'HIGH', override: { override_type: 'CHANGE_PRIORITY' } as never }))).toBe('HIGH');
  });
});

describe('average travel time', () => {
  const event = (phase: string, time: string, resource_id = 'fire-01') => ({ phase, time, resource_id, decision_id: 'd1' });

  it('has no value until a unit has arrived', () => {
    expect(averageTravel(undefined)).toBeNull();
    expect(
      averageTravel(execution('travelling', { events: [event('travelling', '2026-09-27T10:00:00Z')] as never })),
    ).toBeNull();
  });

  it('averages completed journeys only', () => {
    const events = [
      event('travelling', '2026-09-27T10:00:00Z'),
      event('travelling', '2026-09-27T10:00:00Z', 'fire-02'),
      event('travelling', '2026-09-27T10:00:00Z', 'fire-03'),
      event('arrived', '2026-09-27T10:02:00Z'),
      event('arrived', '2026-09-27T10:04:00Z', 'fire-02'),
    ];
    expect(averageTravel(execution('arrived', { events: events as never }))).toEqual({ seconds: 180, journeys: 2 });
  });

  it('measures from the start of the trip, as Reports does, and not from the dispatch one tick before', () => {
    // The Reports page: "Decision to dispatch 1 s", "Travel 1 min" for the same trip.
    const events = [
      event('dispatched', '2026-09-27T10:00:02Z'),
      event('travelling', '2026-09-27T10:00:03Z'),
      event('arrived', '2026-09-27T10:01:03Z'),
    ];
    expect(averageTravel(execution('arrived', { events: events as never }))).toEqual({ seconds: 60, journeys: 1 });
  });
});

describe('who has to act', () => {
  const override = (id: string, type: OverrideType, more: Partial<DecisionRecord> = {}) =>
    decision(id, 'OVERRIDE_ACTIVE', {
      override: { override_type: type, operator_id: 'op-1', reason: 'r' } as DecisionRecord['override'],
      ...more,
    });
  const only = (...args: Parameters<typeof buildCases>) => buildCases(...args)[0];
  const held = [unit('fire-01', 'a')];

  it('keeps the ruling decision in force after a priority change', () => {
    const change = override('a', 'CHANGE_PRIORITY');
    expect(status([incident('a')], [decision('a', 'HOLD_FOR_HUMAN'), change], [])).toBe('held');
    expect(status([incident('a')], [decision('a', 'CONTENTION_ESCALATION'), change, change], [])).toBe('shortage');
    expect(status([incident('a')], [decision('a', 'AUTO_APPROVED'), change], held, execution('travelling'))).toBe('travelling');
  });

  it('shows a shortage when a person asked for a unit and none was free', () => {
    expect(status([incident('a')], [decision('a', 'HOLD_FOR_HUMAN'), override('a', 'ASSIGN_RESOURCES')], [])).toBe('shortage');
  });

  it('holds a case that was passed on or marked untrusted, also when a unit is still reserved', () => {
    for (const type of ['ESCALATE_TO_HUMAN', 'MARK_DATA_UNTRUSTED'] as const) {
      const item = only([incident('a')], [decision('a', 'AUTO_APPROVED'), override('a', type)], held, execution('cancelled'));
      expect(item).toMatchObject({ status: 'held', needsPerson: true });
      expect(item.units).toHaveLength(1);
    }
  });

  it('keeps a rejected report rejected after any override', () => {
    const rejected = [incident('a', { validation_status: 'hard_rejected' })];
    expect(status(rejected, [decision('a', 'REJECTED_INPUT'), override('a', 'ASSIGN_RESOURCES')], [])).toBe('rejected');
    expect(status(rejected, [], [])).toBe('rejected');
  });

  it('does not hide a shortage or a hold behind a unit from an earlier decision', () => {
    const earlier = decision('a', 'AUTO_APPROVED');
    expect(status([incident('a')], [earlier, decision('a', 'CONTENTION_ESCALATION')], held)).toBe('shortage');
    expect(status([incident('a')], [earlier, decision('a', 'HOLD_FOR_HUMAN')], held)).toBe('held');
  });

  it('separates "policy sends no unit" from "a unit is missing"', () => {
    const low = decision('a', 'AUTO_APPROVED', { priority: 'LOW', assigned_resource_ids: [] });
    expect(only([incident('a')], [low], [])).toMatchObject({ status: 'no_dispatch', needsPerson: false });
    // A person raised the priority, so the empty response is no longer what policy decided.
    expect(only([incident('a')], [low, override('a', 'CHANGE_PRIORITY', { priority: 'HIGH' })], [])).toMatchObject({
      status: 'no_unit',
      needsPerson: true,
    });
  });

  it('holds a case when a model failed, but not when only Laya failed', () => {
    const failed = decision('a', 'MODEL_DEGRADED', { matched_rules: ['R-MODEL-FAILURE-HOLD-01'] });
    expect(status([incident('a')], [failed], [])).toBe('held');
    const noLaya = decision('a', 'MODEL_DEGRADED', { matched_rules: ['R-LAYA-MODEL-DEGRADED-01'] });
    expect(status([incident('a')], [noLaya], held)).toBe('assigned');
  });

  it('asks for a person when a unit cannot move, because the case will never close by itself', () => {
    const approved = [decision('a', 'AUTO_APPROVED')];
    for (const phase of ['route_unavailable', 'cancelled'])
      expect(only([incident('a')], approved, held, execution(phase))).toMatchObject({ status: 'stuck', needsPerson: true });
  });

  it('shows the least advanced unit of a team', () => {
    const team = [unit('fire-01', 'a'), unit('fire-02', 'a')];
    const phases = (...list: string[]) =>
      ({
        enabled: true,
        events: [],
        units: list.map((phase, index) => ({ resource_id: `fire-0${index + 1}`, incident_id: 'a', phase })),
      }) as unknown as ExecutionSnapshot;
    const approved = [decision('a', 'AUTO_APPROVED')];
    expect(status([incident('a')], approved, team, phases('responding', 'travelling'))).toBe('travelling');
    expect(status([incident('a')], approved, team, phases('responding', 'arrived'))).toBe('on_scene');
    expect(status([incident('a')], approved, team, phases('responding', 'route_unavailable'))).toBe('stuck');
  });

  it('keeps the record that rules next to the newest one', () => {
    const hold = decision('a', 'HOLD_FOR_HUMAN');
    const change = override('a', 'CHANGE_PRIORITY');
    expect(only([incident('a')], [hold, change], [])).toMatchObject({ decision: change, ruling: hold });
    expect(only([incident('a')], [], []).ruling).toBeNull();
    // What policy itself wrote stays readable after a person has ruled.
    const sent = override('a', 'ASSIGN_RESOURCES');
    expect(only([incident('a')], [hold, change, sent], [])).toMatchObject({ ruling: sent, policy: hold });
  });

  it('names what the reports disagree about', () => {
    const about = (...reasons: string[]) =>
      disagreements(only([incident('a')], [decision('a', 'HOLD_FOR_HUMAN', { signals: { severity: { status: 'ok' }, data_quality: { reasons } } } as never)], []));
    expect(about('conflicting_injury_count', 'dq_model_score:0.00')).toEqual(['the injuries']);
    expect(about('contradictory_reports', 'conflicting_road_segment')).toEqual(['how serious it is', 'the road']);
    expect(about('dq_model_score:0.00')).toEqual([]);
  });

  it('finds a case by id, place, type or note', () => {
    const cases = buildCases([incident('inc-1'), incident('inc-2', { zone: 'south', notes: 'Smoke at the school' })], [], []);
    const find = (text: string) => filterCases(cases, { ...NO_FILTERS, text }).map((item) => item.incident.incident_id);
    expect(find('INC-1')).toEqual(['inc-1']);
    expect(find('south')).toEqual(['inc-2']);
    expect(find(' smoke ')).toEqual(['inc-2']);
    expect(find('fire')).toHaveLength(2);
  });
});
