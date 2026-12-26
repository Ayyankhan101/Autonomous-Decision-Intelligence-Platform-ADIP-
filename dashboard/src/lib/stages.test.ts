import { describe, expect, it } from 'vitest';
import type { AuditEntry, DecisionRecord, ExecutionSnapshot, IncidentDetail, IncidentRecord, OverrideType, Resource } from '../types/api';
import { buildCases, comparisonRecord, disagreements } from './cases';
import { STAGE_GROUPS, STAGE_ORDER, currentStage, progressSummary, sharedTimes, stagesOf, type StageInput, type StageKey } from './stages';

const POLICY_TIME = '2026-09-27T10:01:00Z';
const incident = (more: Partial<IncidentRecord> = {}) =>
  ({
    incident_id: 'a',
    incident_type: 'fire',
    zone: 'north',
    lifecycle: 'validated',
    validation_status: 'valid',
    first_seen_simulated: '2026-09-27T10:00:00Z',
    latest_simulated: '2026-09-27T10:00:00Z',
    source_ids: ['caller-1'],
    report_count: 1,
    ...more,
  }) as IncidentRecord;

const units = [
  { resource_id: 'fire-01', type: 'fire_truck', status: 'available', selected: true },
  { resource_id: 'fire-02', type: 'fire_truck', status: 'available', selected: false },
];
const review = { units, unavailable_types: [], ranking: 'zone_then_id' };
const shortage = { units: units.map((unit) => ({ ...unit, selected: false, status: 'busy' })), unavailable_types: ['fire_truck'] };
let serial = 0;
const record = (more: object = {}) =>
  ({
    decision_id: `dec-${++serial}`,
    incident_id: 'a',
    dry_run: false,
    state: 'AUTO_APPROVED',
    priority: 'HIGH',
    matched_rules: ['R-AUTO-APPROVE-01'],
    recommended_resources: ['fire_truck'],
    assigned_resource_ids: ['fire-01'],
    reasons: [],
    signals: {
      severity: { status: 'ok', prediction: 'severe', confidence: 0.9 },
      traffic: { status: 'ok' },
      data_quality: { reasons: [] },
    },
    laya: { status: 'ok', suggested_priority: 'HIGH', recommended_resource_type: 'fire_truck', suggested_needs_human_review: false },
    unit_review: review,
    decision_time_simulated: POLICY_TIME,
    ...more,
  }) as unknown as DecisionRecord;
const conflict = { severity: { status: 'ok', prediction: 'severe' }, traffic: { status: 'ok' }, data_quality: { reasons: ['conflicting_injury_count'] } };
const held = (more: object = {}) =>
  record({ state: 'HOLD_FOR_HUMAN', matched_rules: ['R-DATA-QUALITY-HOLD-01'], unit_review: null, assigned_resource_ids: [], ...more });
const low = () => record({ priority: 'LOW', assigned_resource_ids: [], unit_review: { ...review, units: units.map((unit) => ({ ...unit, selected: false })) } });
const rejected = (more: object = {}) =>
  record({
    state: 'REJECTED_INPUT',
    priority: 'LOW',
    matched_rules: ['R-INPUT-REJECT-01'],
    laya: null,
    unit_review: null,
    recommended_resources: [],
    assigned_resource_ids: [],
    signals: { severity: { status: 'invalid_input' }, traffic: { status: 'invalid_input' }, data_quality: { reasons: ['hard_invalid_input'] } },
    decision_time_simulated: '2026-09-27T10:03:00Z',
    ...more,
  });
/** As the backend writes it: the time of the original decision stays on the copy. */
const signed = (override_type: OverrideType, more: object = {}) =>
  record({
    state: 'OVERRIDE_ACTIVE',
    override: { override_type, operator_id: 'op-1', reason: 'Caller confirmed.', timestamp: '2026-09-27T10:05:00Z' },
    ...more,
  });

const reserved = { resource_id: 'fire-01', type: 'fire_truck', status: 'assigned', assigned_incident_id: 'a' } as Resource;
const travel = (phase: string | null, events: [phase: string, time: string, decision: string][] = [], first = 1) =>
  ({
    enabled: true,
    units: phase ? [{ resource_id: 'fire-01', category: 'fire_truck', incident_id: 'a', phase }] : [],
    events: events.map(([name, time, decision_id], index) => ({
      sequence: first + index,
      time: `2026-09-27T${time}Z`,
      incident_id: 'a',
      resource_id: 'fire-01',
      decision_id,
      phase: name,
    })),
  }) as unknown as ExecutionSnapshot;

interface Setup extends StageInput {
  incident?: IncidentRecord;
  history?: DecisionRecord[];
  held?: Resource[];
}
const build = ({ incident: about = incident(), history = [], held: pool = [], ...input }: Setup) => {
  const [item] = buildCases([about], history, pool, input.execution);
  return stagesOf(item, input);
};
const run = (setup: Setup) =>
  Object.fromEntries(build(setup).map((stage) => [stage.key, stage])) as Record<StageKey, ReturnType<typeof build>[number]>;
const states = (setup: Setup) => build(setup).map((stage) => stage.status).join(' ');
const everything = (setup: Setup) => build(setup).flatMap((stage) => [stage.text, ...stage.facts, ...stage.warnings]).join(' ');

describe('the seven stages', () => {
  it('hold every step once, in the order of the backend', () => {
    expect(STAGE_GROUPS).toHaveLength(7);
    expect(STAGE_GROUPS.flatMap((group) => group.steps)).toEqual([...STAGE_ORDER]);
  });
  it('give each step its number', () => {
    expect(build({}).map((stage) => stage.code)).toEqual(['1', '2.1', '2.2', '3', '4.1', '4.2', '5.1', '5.2', '6', '7']);
  });
});

describe('the steps of a case', () => {
  it('follow the order in which the backend works', () => {
    expect(STAGE_ORDER.indexOf('rules')).toBeLessThan(STAGE_ORDER.indexOf('units'));
    expect(build({ history: [record()] }).map((stage) => stage.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('do not claim progress before a decision is recorded', () => {
    expect(states({})).toBe('done wait wait wait wait wait wait wait wait wait');
    expect(run({}).approval.text).toBe('No decision is recorded.');
  });

  it('stop at the person when policy asked for one', () => {
    const setup = { incident: incident({ report_count: 2, source_ids: ['caller-1', 'camera-2'] }), history: [held({ signals: conflict })] };
    expect(states(setup)).toBe('done done attention done done attention wait wait wait wait');
    const stages = build(setup);
    expect(currentStage(stages).key).toBe('approval');
    expect(run(setup).compared.warnings).toEqual(['The reports disagree about the injuries. Neither is treated as false.']);
    expect(progressSummary(stages)).toBe('step 4.2, Human review, needs attention, 1 warning');
  });

  it('keep the hold of policy next to the approval of a person, each with its own time', () => {
    const { rules, approval, units: compared, dispatch } = run({
      history: [held(), signed('ASSIGN_RESOURCES')],
      held: [reserved],
    });
    expect(rules.text).toContain('Policy stopped automatic dispatch because the report data looks unusual');
    expect(rules.time).toBe(POLICY_TIME);
    expect(approval).toMatchObject({ label: 'Human review', status: 'done', text: 'op-1 approved a response.', time: '2026-09-27T10:05:00Z' });
    expect(approval.facts.join(' ')).toContain('Human review required');
    expect(compared).toMatchObject({ status: 'done', time: '2026-09-27T10:05:00Z' });
    expect(compared.text).toBe('2 units were compared. Fire Truck FIRE-01 was chosen.');
    expect(dispatch.status).toBe('done');
  });

  it('never call a lifted hold an approval', () => {
    const { approval } = run({ history: [held(), signed('OVERRIDE_AUTOMATION_HOLD', { unit_review: null, assigned_resource_ids: [] })] });
    expect(approval).toMatchObject({ status: 'attention', text: 'op-1 lifted the hold. This does not send a unit.' });
  });

  it('still wait for a person after someone asked for another check', () => {
    const { approval } = run({ history: [record(), signed('ESCALATE_TO_HUMAN')], held: [reserved] });
    expect(approval).toMatchObject({ status: 'attention', text: 'op-1 asked for another check. A person must still decide.' });
  });

  it('do not say that somebody approved a case that was closed during a hold', () => {
    const closed = { incident: incident({ lifecycle: 'resolved' }), history: [held()] };
    expect(run(closed).approval).toMatchObject({ status: 'skip', text: 'Nobody decided on this hold before the case closed.' });
    expect(run(closed).dispatch.status).toBe('skip');
  });

  it('say that an earlier signature no longer counts when policy decided again', () => {
    const { approval } = run({ history: [held(), signed('ASSIGN_RESOURCES'), held()], held: [reserved] });
    expect(approval.status).toBe('attention');
    expect(approval.facts.join(' ')).toContain('An earlier decision by op-1 no longer counts');
  });

  it('put a shortage at the units, not at the approval', () => {
    const history = [record({ state: 'CONTENTION_ESCALATION', matched_rules: ['R-CONTENTION-ESCALATE-01'], unit_review: shortage, assigned_resource_ids: [] })];
    expect(run({ history }).approval).toMatchObject({ label: 'Approval or human review', status: 'done', text: 'No rule asked for a hold.' });
    expect(run({ history }).units).toMatchObject({ status: 'attention' });
    expect(currentStage(build({ history })).key).toBe('units');
  });

  it('take the time of the newest report from the report, not from the case, which also moves when it closes', () => {
    const two = incident({ report_count: 2, lifecycle: 'resolved', latest_simulated: '2026-09-27T10:30:00Z' });
    const detail = {
      incident: { incident_id: 'a' },
      reports: ['10:00:01', '10:00:02'].map((time) => ({ event_id: time, simulated_time: `2026-09-27T${time}Z` })),
      validations: [],
    } as unknown as IncidentDetail;
    expect(run({ incident: two, history: [record()], detail }).received.facts).toEqual(['The newest report is from 10:00:02 UTC.']);
    expect(run({ incident: two, history: [record()] }).received.facts).toEqual([]);
  });

  it('say what each model reads', () => {
    const facts = run({ history: [record()] }).assessment.facts.join(' ');
    expect(facts).toContain('The classifier and the traffic model read the first report and the number of reports.');
    expect(facts).toContain('data-quality check, which compares all reports');
  });

  it('never speak of an approved response at Low priority', () => {
    expect(states({ history: [low()] })).toBe('done done skip done done done done skip skip wait');
    expect(everything({ history: [low()] })).not.toMatch(/approved/i);
  });

  it('never call a choice the best one or a score a guarantee', () => {
    const all = everything({ history: [record()], held: [reserved] });
    expect(all).not.toMatch(/optimal|best/i);
    expect(all).toContain('A score is not a guarantee');
  });
});

describe('recorded times', () => {
  it('say which steps share the one time of the decision', () => {
    expect(sharedTimes(build({ history: [record()], held: [reserved] }))).toEqual([
      'Steps 2.1 to 5.1 share one recorded time, because the whole decision is one record.',
    ]);
    expect(sharedTimes(build({ history: [held(), signed('ASSIGN_RESOURCES')], held: [reserved] }))[0]).toContain('Steps 2.1 to 4.1 ');
    expect(sharedTimes(build({}))).toEqual([]);
  });

  it('never run backwards after an approval', () => {
    const times = build({ history: [held(), signed('ASSIGN_RESOURCES')], held: [reserved] }).flatMap((stage) => (stage.time ? [Date.parse(stage.time)] : []));
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });
});

describe('input checks', () => {
  const detail = (soft: string[][]) =>
    ({
      incident: { incident_id: 'a' },
      reports: soft.map((_, index) => ({ event_id: `e${index}` })),
      validations: soft.map((codes, index) => ({
        event_id: `e${index}`,
        hard_errors: [],
        soft_warnings: codes.map((code) => ({ severity: 'soft', code, message: code })),
      })),
    }) as unknown as IncidentDetail;

  it('never say "passed" while the results are not loaded', () => {
    const { checks } = run({ history: [record()] });
    expect(checks.text).toBe('No failed check is recorded.');
    expect(checks.facts).toEqual(['The result of each check is not loaded.']);
    // One of two reports is missing in this answer.
    const late = run({ incident: incident({ report_count: 2 }), history: [record()], detail: detail([[]]) });
    expect(late.checks.text).toBe('No failed check is recorded.');
  });

  it('name the report that raised a warning, and stay done', () => {
    const { checks } = run({ incident: incident({ report_count: 2 }), history: [record()], detail: detail([[], ['free_text_notes_present']]) });
    expect(checks.status).toBe('done');
    expect(checks.warnings).toHaveLength(1);
    expect(checks.warnings[0]).toMatch(/^Report 2: /);
  });
});

describe('a rejected report', () => {
  const placeholder = incident({ incident_type: 'accident', validation_status: 'hard_rejected', source_ids: [], first_seen_simulated: '2026-09-27T10:00:00Z' });

  it('that could not be read shows none of the invented facts', () => {
    const setup = { incident: placeholder, history: [rejected()] };
    expect(states(setup)).toBe('done attention skip skip done attention skip skip skip wait');
    expect(run(setup).received.time).toBeNull();
    expect(everything(setup)).not.toMatch(/accident|north|10:00:00/i);
    expect(run(setup).assessment.text).toContain('did not run');
  });

  it('after a good one keeps the earlier assessment and says where it is from', () => {
    const setup = { incident: incident({ validation_status: 'hard_rejected' }), history: [record(), rejected()], held: [reserved] };
    const { checks, assessment, units: compared, dispatch } = run(setup);
    expect(checks).toMatchObject({ status: 'attention', time: '2026-09-27T10:03:00Z' });
    expect(assessment).toMatchObject({ status: 'done', time: POLICY_TIME });
    expect(assessment.facts.join(' ')).toContain('before a report was rejected');
    expect(compared.status).toBe('done');
    expect(dispatch.warnings).toEqual(['Fire Truck FIRE-01 is still reserved from an earlier decision, but not moving.']);
  });

  const twoReports = incident({ validation_status: 'hard_rejected', report_count: 2, source_ids: ['caller-1', 'camera-2'] });
  /** A conflicting report that arrives after a rejected one: the models run, and the case stays rejected. */
  const disputed = () =>
    rejected({ signals: conflict, laya: { status: 'ok', suggested_priority: 'HIGH' }, decision_time_simulated: '2026-09-27T10:04:00Z' });

  it('never hides a conflict, in the steps or in the panel, whatever the order of the reports', () => {
    for (const history of [
      [record(), rejected(), disputed()],
      [held({ signals: conflict }), rejected()],
    ]) {
      const [item] = buildCases([twoReports], history, []);
      expect(disagreements(item)).toEqual(['the injuries']);
      expect(run({ incident: twoReports, history }).compared.warnings).toEqual(['The reports disagree about the injuries. Neither is treated as false.']);
    }
  });

  it('has the time of the decision that rejected it, not of a later one', () => {
    expect(run({ incident: twoReports, history: [record(), rejected(), disputed()] }).checks.time).toBe('2026-09-27T10:03:00Z');
  });

  it('counts only the usable reports as received', () => {
    expect(run({ incident: twoReports, history: [record(), rejected()] }).received.text).toBe('2 usable reports from 2 sources.');
  });

  it('gives no unit to a person who asks for one, and keeps the real comparison', () => {
    const asked = signed('ASSIGN_RESOURCES', {
      override: { override_type: 'ASSIGN_RESOURCES', operator_id: 'op-1', reason: 'Go.', timestamp: '2026-09-27T10:05:00Z', previous_state: 'REJECTED_INPUT' },
      unit_review: { units: [], unavailable_types: [] },
      assigned_resource_ids: [],
    });
    const setup = { incident: incident({ validation_status: 'hard_rejected' }), history: [record(), rejected(), asked], held: [reserved] };
    const { approval, units: found } = run(setup);
    expect(approval.text).toBe('op-1 asked for a unit. None was assigned, because a report of this case was rejected.');
    expect(approval.facts.join(' ')).toContain('The decision of policy stays on record: Input rejected');
    expect(found.text).toBe('2 units were compared. Fire Truck FIRE-01 was chosen.');
    expect(found.facts.join(' ')).toContain('decision at 10:01:00 UTC, before a report was rejected');
    expect(comparisonRecord(buildCases([setup.incident], setup.history, setup.held)[0])).toBe(setup.history[0]);
  });

  it('does not hide that the models ran on a later good one', () => {
    const later = rejected({ signals: record().signals, laya: { status: 'ok', suggested_priority: 'HIGH' } });
    const { assessment } = run({ incident: incident({ validation_status: 'hard_rejected' }), history: [rejected(), later] });
    expect(assessment.status).toBe('done');
  });
});

describe('models that gave no answer', () => {
  const noLaya = { laya: { status: 'timeout' }, state: 'MODEL_DEGRADED' };
  it('are a warning when dispatch still goes on, and stop the case when policy says so', () => {
    const goesOn = run({ history: [record({ ...noLaya, matched_rules: ['R-LAYA-MODEL-DEGRADED-01'] })], held: [reserved] });
    expect(goesOn.assessment).toMatchObject({ status: 'done', warnings: ['Laya gave no usable advice, so only the fixed rules were used.'] });
    const stops = run({ history: [held({ state: 'MODEL_DEGRADED', matched_rules: ['R-MODEL-FAILURE-HOLD-01'], signals: { ...conflict, severity: { status: 'error' } } })] });
    expect(stops.assessment.status).toBe('attention');
    const failed = held({ state: 'MODEL_DEGRADED', matched_rules: ['R-MODEL-FAILURE-HOLD-01'] });
    expect(run({ history: [failed, signed('ASSIGN_RESOURCES')], held: [reserved] }).assessment.status).toBe('done');
  });
});

describe('dispatch, response and outcome', () => {
  const approved = record();
  const id = approved.decision_id;
  const base = { history: [approved], held: [reserved] };

  it('say "assigned", not "dispatched", when no movement is shown', () => {
    for (const setup of [{}, { live: true }]) {
      const { dispatch, response } = run({ ...base, ...setup });
      expect(dispatch.text).toBe('Fire Truck FIRE-01 is assigned.');
      expect(response).toMatchObject({ status: 'none' });
    }
    expect(run({ ...base, live: true }).dispatch.facts.join(' ')).toContain('No vehicle tracking');
  });

  it('follow a simulated trip', () => {
    const left: [string, string, string] = ['dispatched', '10:02:00', id];
    const moving = run({ ...base, execution: travel('travelling', [left]) });
    expect(moving.dispatch).toMatchObject({ status: 'done', time: '2026-09-27T10:02:00Z' });
    expect(moving.response).toMatchObject({ status: 'now', text: 'Fire Truck FIRE-01 is on the way.' });
    const there = run({ ...base, execution: travel('responding', [left, ['arrived', '10:04:00', id]]) });
    expect(there.response).toMatchObject({ status: 'now', time: '2026-09-27T10:04:00Z' });
  });

  it('stop at the dispatch when a unit cannot move', () => {
    const { dispatch, response } = run({ ...base, execution: travel('route_unavailable', [['route_unavailable', '10:02:00', id]]) });
    expect(dispatch).toMatchObject({ status: 'attention', time: '2026-09-27T10:02:00Z' });
    expect(response.status).toBe('wait');
  });

  it('do not forget a unit that left before a new hold stopped it', () => {
    const left: [string, string, string][] = [['dispatched', '10:02:00', id], ['cancelled', '10:03:00', id]];
    const setup = { history: [approved, held({ signals: conflict })], held: [reserved], execution: travel('cancelled', left) };
    const { dispatch, response } = run(setup);
    expect(dispatch).toMatchObject({ status: 'stopped', time: '2026-09-27T10:03:00Z' });
    expect(dispatch.text).toBe('FIRE-01 left the station in the simulation. The trip was then stopped.');
    expect(response.status).toBe('wait');
    expect(currentStage(build(setup)).key).toBe('approval');
    const onScene = run({ ...setup, execution: travel('cancelled', [left[0], ['arrived', '10:02:30', id], left[1]]) });
    expect(onScene.response).toMatchObject({ status: 'stopped', text: 'FIRE-01 arrived in the simulation. The response was then stopped.' });
  });

  it('blame a missing route only for the unit that has none', () => {
    const second = { ...reserved, resource_id: 'fire-02' } as Resource;
    const execution = travel('cancelled', [['dispatched', '10:02:00', id], ['cancelled', '10:03:00', id]]);
    execution.units.push({ ...execution.units[0], resource_id: 'fire-02', phase: 'route_unavailable' });
    const { dispatch } = run({ history: [approved, held(), signed('ASSIGN_RESOURCES')], held: [reserved, second], execution });
    expect(dispatch.status).toBe('attention');
    expect(dispatch.facts).toEqual([
      'The simulation found no road route for Fire Truck FIRE-02. The simulated trip of Fire Truck FIRE-01 was stopped.',
      'FIRE-01 left the station in the simulation. The trip was then stopped.',
    ]);
  });

  it('ignore the movement of an older case with the same id', () => {
    const { dispatch } = run({ incident: incident({ lifecycle: 'resolved' }), history: [low()], execution: travel(null, [['dispatched', '10:02:00', 'dec-old']]) });
    expect(dispatch.status).toBe('skip');
  });

  it('say who or what closed the case', () => {
    const resolved = incident({ lifecycle: 'resolved' });
    const entry = { action: 'INCIDENT_RESOLVED', actor: 'op-2', reason: 'Fire is out.', timestamp: '2026-09-27T10:20:00Z' } as AuditEntry;
    expect(run({ incident: resolved, history: [approved], audit: [entry] }).outcome).toMatchObject({
      status: 'done',
      text: 'op-2 closed the case.',
      time: '2026-09-27T10:20:00Z',
      facts: ['Reason: “Fire is out.”'],
    });
    expect(run({ incident: resolved, history: [approved], audit: [{ ...entry, actor: 'system' }] }).outcome).toMatchObject({
      text: 'The simulated response ended, so the case closed by itself.',
      time: '2026-09-27T10:20:00Z',
    });
    const dismissed = run({ incident: resolved, history: [held(), signed('DISMISS_INCIDENT', { unit_review: null, assigned_resource_ids: [] })] });
    expect(dismissed.outcome).toMatchObject({ text: 'op-1 dismissed the case.', time: '2026-09-27T10:05:00Z' });
    expect(dismissed.dispatch.status).toBe('skip');
    const ended = run({ incident: resolved, history: [approved], execution: travel(null, [['arrived', '10:04:00', id], ['resolved', '10:09:00', id]]) });
    expect(ended.response.status).toBe('done');
    expect(ended.outcome).toMatchObject({ time: '2026-09-27T10:09:00Z' });
    expect(run({ incident: resolved, history: [approved] }).outcome.time).toBeNull();
  });

  it('do not turn a lost movement record into "no arrival"', () => {
    const lost = run({ incident: incident({ lifecycle: 'resolved' }), history: [approved], execution: travel(null, [['released', '11:00:00', 'dec-other']], 400) });
    expect(lost.response).toMatchObject({ status: 'none' });
    expect(lost.response.facts.join(' ')).toContain('oldest movement records are no longer kept');
  });
});
