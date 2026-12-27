import { describe, expect, it } from 'vitest';
import type { DecisionRecord, IncidentRecord, OverrideType, Resource } from '../types/api';
import { buildCases, type Case } from './cases';
import { DISPATCH, SCENARIOS, chapters, clockRuns, counter, findShown, onMap, reachedStep, recommended, sameTimeNote, standing, startScenario, stepFrom, storyStages, tell } from './presenter';
import { STAGE_ORDER, stagesOf, type StageKey } from './stages';

const POLICY_TIME = '2026-09-27T10:01:00Z';
let serial = 0;
const record = (more: object = {}) =>
  ({
    decision_id: `dec-${++serial}`,
    incident_id: 'a',
    state: 'AUTO_APPROVED',
    priority: 'HIGH',
    matched_rules: ['R-AUTO-APPROVE-01'],
    assigned_resource_ids: ['fire-01'],
    signals: { severity: { status: 'ok', prediction: 'severe' }, traffic: { status: 'ok' }, data_quality: { reasons: [] } },
    laya: { status: 'ok', suggested_priority: 'HIGH', suggested_needs_human_review: false },
    unit_review: { units: [{ resource_id: 'fire-01', type: 'fire_truck', status: 'available', selected: true }], unavailable_types: [], ranking: 'zone_then_id' },
    decision_time_simulated: POLICY_TIME,
    ...more,
  }) as unknown as DecisionRecord;
const held = (more: object = {}) =>
  record({
    state: 'HOLD_FOR_HUMAN',
    priority: 'MEDIUM',
    matched_rules: ['R-LAYA-HUMAN-REVIEW-SUGGESTED-01', 'R-DATA-QUALITY-HOLD-01'],
    assigned_resource_ids: [],
    unit_review: null,
    signals: { severity: { status: 'ok', prediction: 'severe' }, traffic: { status: 'ok' }, data_quality: { reasons: ['contradictory_reports'] } },
    laya: { status: 'ok', suggested_priority: 'MEDIUM', suggested_needs_human_review: true },
    ...more,
  });
const signed = (override_type: OverrideType, more: object = {}, timestamp = '2026-09-27T10:05:00Z') =>
  held({ state: 'OVERRIDE_ACTIVE', override: { override_type, operator_id: 'op-1', reason: 'Call the reporter back.', timestamp }, ...more });
const approved = (timestamp?: string) =>
  signed('ASSIGN_RESOURCES', { assigned_resource_ids: ['fire-01'], unit_review: record().unit_review }, timestamp);

const reserved = { resource_id: 'fire-01', type: 'fire_truck', status: 'assigned', assigned_incident_id: 'a' } as Resource;
const caseOf = (history: DecisionRecord[], more: Partial<IncidentRecord> = {}, units: Resource[] = []) =>
  buildCases(
    [
      {
        incident_id: 'a',
        incident_type: 'fire',
        zone: 'north',
        lifecycle: 'validated',
        validation_status: 'valid',
        first_seen_simulated: '2026-09-27T10:00:00Z',
        source_ids: ['operator-01'],
        report_count: 1,
        ...more,
      } as IncidentRecord,
    ],
    history,
    units,
  )[0];
const two: Partial<IncidentRecord> = { report_count: 2, source_ids: ['operator-01', 'sensor-alt-02'], incident_type: 'accident', zone: 'central' };
const closed = { lifecycle: 'resolved' } as const;
const at = (key: StageKey) => STAGE_ORDER.indexOf(key);
const told = (item: Case, key: StageKey) => tell(item, stagesOf(item)[at(key)]);

describe('moving through the story', () => {
  it('never shows a step that the case has not reached', () => {
    const stages = stagesOf(caseOf([held()], two));
    expect(reachedStep(stages)).toBe(at('approval'));
    expect(stepFrom(at('rules'), stages, 1)).toBe(at('approval'));
    expect(stepFrom(at('approval'), stages, 1)).toBe(at('approval'));
  });
  it('goes back one step at a time and stops at the first', () => {
    const stages = stagesOf(caseOf([held()], two));
    expect(stepFrom(3, stages, -1)).toBe(2);
    expect(stepFrom(0, stages, -1)).toBe(0);
  });
  it('passes over the vehicle steps when no vehicle was needed, in both directions', () => {
    const stages = stagesOf(caseOf([held(), signed('DISMISS_INCIDENT')], { ...two, ...closed }));
    expect(stepFrom(at('approval'), stages, 1)).toBe(at('outcome'));
    expect(stepFrom(at('outcome'), stages, -1)).toBe(at('approval'));
  });
  it('still shows that a single report has nothing to be compared with', () => {
    const stages = stagesOf(caseOf([record()], {}, [reserved]));
    expect(stages[at('compared')].status).toBe('skip');
    expect(stepFrom(at('checks'), stages, 1)).toBe(at('compared'));
  });
});

describe('a click on the timeline', () => {
  const stages = stagesOf(caseOf([held()], two));
  const to = (label: string, view: number) => chapters(stages, view).find((chapter) => chapter.label === label)!.to;
  it('opens the first step of another part, and the next step of the part on screen', () => {
    expect(to('Verification', at('received'))).toBe(at('checks'));
    expect(to('Verification', at('checks'))).toBe(at('compared'));
    expect(to('Verification', at('compared'))).toBe(at('checks'));
    expect(to('Decision', at('approval'))).toBe(at('rules'));
  });
});

describe('the case on screen', () => {
  const item = caseOf([record({ decision_id: 'dec-now' })]);
  it('is found by its decision too, because a reset gives the id of its incident away again', () => {
    expect(findShown([item], { id: 'a', decisionId: 'dec-now', session: 1 })).toBe(item);
    expect(findShown([item], { id: 'a', decisionId: 'dec-before', session: 1 })).toBeUndefined();
    expect(findShown([item], { id: 'a', decisionId: null, session: null })).toBe(item);
  });
  it('does not point to sections that only the case panel has', () => {
    const lines = (stages: ReturnType<typeof stagesOf>) => stages.flatMap((stage) => stage.facts).filter((line) => line.includes('under “'));
    const stages = stagesOf(caseOf([record()], {}, [reserved]));
    expect(lines(stages)).toHaveLength(3);
    expect(lines(storyStages(stages))).toEqual([]);
    expect(storyStages(stages)[at('units')].facts).toHaveLength(stages[at('units')].facts.length - 1);
  });
});

describe('the simulation clock', () => {
  it('stands still while the steps before the dispatch are explained', () => {
    for (let view = 0; view < DISPATCH; view++) expect(clockRuns(view, true, false)).toBe(false);
  });
  it('runs from the dispatch on, while the story plays', () => {
    expect(clockRuns(DISPATCH, true, false)).toBe(true);
    expect(clockRuns(DISPATCH, false, false)).toBe(false);
  });
  it('runs after the case has closed, so that the unit can return', () => {
    expect(clockRuns(0, false, true)).toBe(true);
  });
});

describe('the seven chapters', () => {
  const find = (item: Case, view: number, label: string) => chapters(stagesOf(item), view).find((chapter) => chapter.label === label)!;
  it('covers every step once and in order', () => {
    const list = chapters(stagesOf(caseOf([record()])), 0);
    expect(list.map((chapter) => chapter.label)).toEqual(['Report', 'Verification', 'Analysis', 'Decision', 'Dispatch', 'Travel', 'Resolution']);
    const moving = chapters(stagesOf(caseOf([record()], {}, [reserved])), 0);
    expect(moving.map((chapter) => chapter.to)).toEqual([0, 1, 3, 4, 6, 8, 9]);
  });
  it('marks a hold in words', () => {
    const item = caseOf([held()], two);
    expect(find(item, 0, 'Decision')).toMatchObject({ state: 'open', note: 'Awaiting review' });
    expect(find(item, 0, 'Dispatch')).toMatchObject({ state: 'wait', note: null, to: null });
    expect(find(item, 0, 'Report')).toMatchObject({ state: 'done', here: true });
  });
  it('has no check mark and nothing to open where a dismissed case sent nobody', () => {
    const item = caseOf([held(), signed('DISMISS_INCIDENT')], { ...two, ...closed });
    expect(find(item, 9, 'Dispatch')).toMatchObject({ state: 'none', note: 'No unit sent', to: null });
    expect(find(item, 9, 'Travel')).toMatchObject({ state: 'none', note: 'No trip', to: null });
    expect(find(item, 9, 'Resolution')).toMatchObject({ state: 'done', here: true });
  });
  it('does not call a dispatch done when policy sent nobody, but still opens the comparison of units', () => {
    const item = caseOf([record({ priority: 'LOW', assigned_resource_ids: [] })]);
    expect(find(item, 9, 'Dispatch')).toMatchObject({ state: 'none', note: 'No unit sent', to: at('units') });
    expect(find(item, 9, 'Travel')).toMatchObject({ state: 'none', note: 'No trip', to: null });
  });
  it('does not call a trip done that nobody saw', () => {
    const item = caseOf([record()], {}, [reserved]);
    expect(find(item, 9, 'Dispatch')).toMatchObject({ state: 'done', note: null });
    expect(find(item, 9, 'Travel')).toMatchObject({ state: 'none', note: 'Not shown', to: at('response') });
  });
  it('says that a report which failed the checks was not used, also after the case is closed', () => {
    const refused = record({ state: 'REJECTED_INPUT', assigned_resource_ids: [], unit_review: null, laya: null, signals: { severity: { status: 'invalid_input' }, traffic: { status: 'invalid_input' }, data_quality: { reasons: [] } } });
    for (const more of [{}, closed]) {
      const item = caseOf([refused], { validation_status: 'hard_rejected', ...more });
      expect(find(item, 0, 'Verification')).toMatchObject({ state: 'none', note: 'Report not used', to: at('checks') });
      expect(find(item, 0, 'Analysis')).toMatchObject({ state: 'none', note: 'Did not run', to: at('assessment') });
    }
  });
  it('marks the part where a case waits for a person, whatever the reason is', () => {
    const short = record({ state: 'CONTENTION_ESCALATION', assigned_resource_ids: [], unit_review: { units: [], unavailable_types: ['fire_truck'] } });
    expect(find(caseOf([short]), 0, 'Dispatch')).toMatchObject({ state: 'open', note: 'Awaiting review' });
    // The reports of a held case disagree, but the decision is the only place where a person acts.
    expect(find(caseOf([held()], two), 0, 'Verification')).toMatchObject({ state: 'done', note: null });
  });
});

describe('the counter', () => {
  it('counts the stages of the timeline, and names the part', () => {
    const stages = stagesOf(caseOf([record()], {}, [reserved]));
    expect(stages.map(counter)).toEqual([
      'Stage 1 of 7: Report',
      'Stage 2 of 7: Verification, part 1 of 2: Input checks',
      'Stage 2 of 7: Verification, part 2 of 2: Reports compared',
      'Stage 3 of 7: Analysis',
      'Stage 4 of 7: Decision, part 1 of 2: Policy rules',
      'Stage 4 of 7: Decision, part 2 of 2: Automatic approval',
      'Stage 5 of 7: Dispatch, part 1 of 2: Units compared',
      'Stage 5 of 7: Dispatch, part 2 of 2: Departure',
      'Stage 6 of 7: Travel',
      'Stage 7 of 7: Resolution',
    ]);
    // The mark on the timeline is always the stage of the counter.
    stages.forEach((stage, view) => {
      const list = chapters(stages, view);
      expect(counter(stage)).toMatch(new RegExp(`^Stage ${list.findIndex((chapter) => chapter.here) + 1} of ${list.length}: ${list.find((chapter) => chapter.here)!.label}`));
    });
  });
});

describe('what a stage changes on the map', () => {
  const still = { gone: false, routed: false };
  const line = (item: Case, key: StageKey, now = still) => onMap(item, stagesOf(item)[at(key)], now);
  it('has no priority before policy sets one', () => {
    const item = caseOf([record()], {}, [reserved]);
    for (const key of ['received', 'checks', 'compared'] as const) expect(line(item, key)).toContain('No priority yet');
    expect(line(item, 'assessment')).toBe('AI suggests high priority. It is not decided yet.');
    expect(line(item, 'rules')).toBe('Policy set high priority.');
  });
  it('says that a hold moves nothing', () => {
    const item = caseOf([held()], two);
    expect(line(item, 'compared')).toBe('The reports disagree. No priority yet.');
    expect(line(item, 'rules')).toBe('Policy set medium priority and stopped dispatch.');
    expect(line(item, 'approval')).toBe('A person must decide. No unit moves yet.');
  });
  it('does not say that nothing moves when a unit has left already', () => {
    expect(line(caseOf([record()], {}, [reserved]), 'approval', { gone: true, routed: true })).toBe('Policy approved the response.');
  });
  it('points to a route only when one is drawn', () => {
    const item = caseOf([record()], {}, [reserved]);
    expect(line(item, 'units', { gone: false, routed: true })).toBe('A unit is chosen. The line on the map is its route.');
    expect(line(item, 'units')).toBe('A unit is chosen.');
  });
});

describe('what the panel says', () => {
  it('starts with the first report only', () => {
    expect(told(caseOf([held()], two), 'received')).toEqual({ title: 'A report arrives', text: 'operator-01 reports an accident in Central Core.' });
    expect(told(caseOf([record()]), 'received').text).toBe('operator-01 reports a fire in North Sector.');
  });
  it('uses the agreed sentence for a hold and says that nothing was sent', () => {
    expect(told(caseOf([held()], two), 'rules')).toEqual({
      title: 'Dispatch is on hold',
      text: 'Automatic dispatch is on hold because this report requires verification. No unit has been sent.',
    });
  });
  it('does not claim a hold any more when a person has approved', () => {
    const { title, text } = told(caseOf([held(), approved()], two, [reserved]), 'rules');
    expect(title).toBe('Dispatch was put on hold');
    expect(text).not.toContain('No unit has been sent');
  });
  it('does not say twice that a person must decide', () => {
    expect(told(caseOf([held()], two), 'approval').text).toBe('Nobody has decided yet.');
  });
  it('names who decided', () => {
    expect(told(caseOf([record()], {}, [reserved]), 'approval').title).toBe('Policy approved the response');
    expect(told(caseOf([held()], two), 'approval').title).toBe('A person must decide');
    expect(told(caseOf([held(), signed('ESCALATE_TO_HUMAN')], two), 'approval').title).toBe('A person must decide');
    expect(told(caseOf([held(), approved()], two, [reserved]), 'approval').title).toBe('A person approved a response');
    expect(told(caseOf([held(), signed('DISMISS_INCIDENT')], { ...two, ...closed }), 'approval').title).toBe('A person closed the case');
  });
  it('does not call it an approval when policy sends nobody', () => {
    const low = record({ priority: 'LOW', assigned_resource_ids: [], unit_review: { units: [], unavailable_types: [] } });
    expect(told(caseOf([low]), 'approval').title).toBe('No rule asked for a hold');
    expect(told(caseOf([low]), 'units').title).toBe('No unit is chosen');
  });
  it('has a title for every step of every kind of case', () => {
    const cases = [
      caseOf([]),
      caseOf([record()], {}, [reserved]),
      caseOf([held()], two),
      caseOf([held(), signed('DISMISS_INCIDENT')], { ...two, ...closed }),
      caseOf([], { validation_status: 'hard_rejected' }),
    ];
    for (const item of cases) for (const stage of stagesOf(item)) expect(tell(item, stage).title).toBeTruthy();
  });
});

describe('the recommended next step', () => {
  it('says whose recommendation it is', () => {
    expect(recommended(caseOf([held()], two))).toBe('Laya recommends that a person reviews this case. Policy requires it.');
  });
  it('does not put words in the mouth of Laya', () => {
    const silent = held({ laya: { status: 'ok', suggested_priority: 'MEDIUM', suggested_needs_human_review: false } });
    expect(recommended(caseOf([silent], two))).toBe('Policy requires that a person reviews this case. Laya did not ask for it.');
    expect(recommended(caseOf([held({ laya: null })], two))).toBe('Policy requires that a person reviews this case. Laya gave no usable advice.');
  });
});

describe('a case that a person put on hold', () => {
  it('does not say that policy asked for it', () => {
    expect(recommended(caseOf([record(), signed('ESCALATE_TO_HUMAN')]))).toBeNull();
  });
});

describe('equal times', () => {
  it('are explained, because they look like automation', () => {
    expect(sameTimeNote(caseOf([held(), approved(POLICY_TIME)], two, [reserved]))).toContain('did not move');
    expect(sameTimeNote(caseOf([held(), approved()], two, [reserved]))).toBeNull();
    expect(sameTimeNote(caseOf([record()], {}, [reserved]))).toBeNull();
  });
});

describe('the session of the Presenter', () => {
  const show = { id: 'a', decisionId: null, session: 7, before: 5 };
  it('is still loading while the data is from before the start', () => {
    expect(standing(show, 7)).toBe('own');
    expect(standing(show, 5)).toBe('loading');
    expect(standing(show, 6)).toBe('loading');
  });
  it('is over after a later session, a restart of the backend, or when it only follows a case', () => {
    expect(standing(show, 8)).toBe('other');
    expect(standing(show, 0)).toBe('other');
    expect(standing(show, undefined)).toBe('other');
    expect(standing({ id: 'a', decisionId: null, session: null }, 7)).toBe('other');
  });
});

describe('starting a scenario', () => {
  const fake = (fail?: string) => {
    const calls: string[] = [];
    const answer = <T,>(name: string, value: T) => () => {
      calls.push(name);
      return name === fail ? Promise.reject(new Error(`${name} failed`)) : Promise.resolve(value);
    };
    return {
      calls,
      api: {
        startSimulation: answer('start', { ok: true }),
        injectIncident: answer('report', { ok: true, incident_id: 'inc-1', decision_ids: ['dec-1'] }),
        pauseSimulation: answer('pause', { ok: true }),
        resumeSimulation: answer('resume', { ok: true }),
        setExecutionSpeed: answer('travel', { session: 7 }),
      } as unknown as Parameters<typeof startScenario>[0],
    };
  };
  it('stops the clock before it turns travel on, so that no unit leaves early', async () => {
    const { api, calls } = fake();
    await expect(startScenario(api, SCENARIOS.A, { supported: true })).resolves.toEqual({ id: 'inc-1', decisionId: 'dec-1', session: 7 });
    expect(calls).toEqual(['start', 'report', 'pause', 'travel']);
  });
  it('leaves travel off when the clock cannot be stopped', async () => {
    const { api, calls } = fake('pause');
    await expect(startScenario(api, SCENARIOS.B, { supported: true })).rejects.toThrow('pause failed');
    expect(calls).not.toContain('travel');
  });
  it('gives the clock back when travel cannot be turned on', async () => {
    const { api, calls } = fake('travel');
    await expect(startScenario(api, SCENARIOS.A, { supported: true })).rejects.toThrow('travel failed');
    expect(calls.at(-1)).toBe('resume');
  });
  it('says that the clock is still stopped when it cannot be given back', async () => {
    const { api } = fake('travel');
    api.resumeSimulation = () => Promise.reject(new Error('resume failed'));
    await expect(startScenario(api, SCENARIOS.A, { supported: true })).rejects.toThrow(/travel failed.*clock is still stopped/);
  });
  it('only adds a report where vehicles cannot be simulated, and never takes the clock', async () => {
    const { api, calls } = fake();
    await expect(startScenario(api, SCENARIOS.A, { supported: false })).resolves.toMatchObject({ session: null });
    expect(calls).toEqual(['report']);
  });
  it('does not start the clock of a session that someone else paused', async () => {
    const { api, calls } = fake();
    api.injectIncident = () => Promise.reject(new Error('simulation paused; resume to inject'));
    await expect(startScenario(api, SCENARIOS.A, { supported: false })).rejects.toThrow('This session is paused, so it accepts no reports.');
    expect(calls).toEqual([]);
  });
  it('reports a missing incident instead of an empty story', async () => {
    const { api } = fake();
    api.injectIncident = () => Promise.resolve({ ok: true, incident_id: null, decision_ids: [] }) as never;
    await expect(startScenario(api, SCENARIOS.A, { supported: true })).rejects.toThrow('did not return an incident');
  });
});
