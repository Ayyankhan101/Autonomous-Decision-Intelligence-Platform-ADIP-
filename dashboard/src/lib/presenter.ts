import { ZONE_GEO } from '../data/peshawarZones';
import type { api } from '../services/api';
import type { IncidentType, OverrideType, Zone } from '../types/api';
import { comparisonRecord, isHeld, judgedRecord, type Case } from './cases';
import { whatNow } from './now';
import { isUnreadable } from './reports';
import { STAGE_GROUPS, STAGE_ORDER, currentStage, stagePlace, type Stage, type StageKey } from './stages';
import { words } from './story';

/** The Presenter tells the seven stages of `stages.ts`, step by step. It only adds a pointer to the step on screen. */
const step = (key: StageKey) => STAGE_ORDER.indexOf(key);
/** The note of the part where a case waits for a person. The timeline marks that part. */
export const AWAITING = 'Awaiting review';
export const RULES = step('rules');
export const UNITS = step('units');
/** The simulation clock is held before this step, so no unit leaves while its reasons are still being explained. */
export const DISPATCH = step('dispatch');
const RESPONSE = step('response');

export const reachedStep = (stages: readonly Stage[]) => currentStage(stages).number - 1;

/** A case that needed no vehicle has nothing to show in the steps about vehicles. */
const passedOver = (stage: Stage, index: number) => index >= UNITS && index <= RESPONSE && stage.status === 'skip';

export function stepFrom(view: number, stages: readonly Stage[], by: 1 | -1): number {
  const end = reachedStep(stages);
  for (let index = view + by; index >= 0 && index <= end; index += by) if (!passedOver(stages[index], index)) return index;
  return view;
}

/** Some facts point to a section of the case panel. The Presenter shows that evidence itself. */
export const storyStages = (stages: readonly Stage[]): Stage[] =>
  stages.map((stage) => ({ ...stage, facts: stage.facts.filter((line) => !line.includes('under “')) }));

export const clockRuns = (view: number, playing: boolean, closed: boolean) => closed || (playing && view >= DISPATCH);

/** The line that says where the story stands. It counts what the timeline shows. */
export function counter(stage: Stage): string {
  const { stage: number, label, part, parts } = stagePlace(stage.key);
  return `Stage ${number} of ${STAGE_GROUPS.length}: ${label}${parts > 1 ? `, part ${part} of ${parts}: ${stage.label}` : ''}`;
}

export interface Chapter {
  label: string;
  /** The step that a click opens: its first one, or the next one when the chapter is already on screen. Null when it has nothing to show. */
  to: number | null;
  /** `none`: the story has passed this part, but what it is named after did not happen. The note says what is true instead. */
  state: 'done' | 'open' | 'wait' | 'none';
  here: boolean;
  note: string | null;
  /** Which part of the stage is on screen, when it has more than one. */
  part: string | null;
}

const UNSEEN: Partial<Record<StageKey, Partial<Record<Stage['status'], string>>>> = {
  dispatch: { skip: 'No unit sent', stopped: 'Stopped' },
  response: { skip: 'No trip', none: 'Not shown', stopped: 'Stopped' },
};
/** What to say about a part that did not happen, although the case has gone past it. */
function unseen(last: Stage, stages: readonly Stage[]): string | null {
  // The AI is only skipped when the report failed the input checks. That stays true after the case is closed.
  const refused = stages[step('assessment')].status === 'skip';
  if (last.key === 'compared') return refused ? 'Report not used' : null;
  if (last.key === 'assessment') return refused ? 'Did not run' : null;
  return UNSEEN[last.key]?.[last.status] ?? null;
}

export function chapters(stages: readonly Stage[], view: number): Chapter[] {
  const reached = reachedStep(stages);
  const next = stepFrom(view, stages, 1);
  return STAGE_GROUPS.map(({ label, steps }) => {
    const [first, last] = [step(steps[0]), step(steps[steps.length - 1])];
    const own = stages.slice(first, last + 1);
    const end = own[own.length - 1];
    const empty = own.every((stage, index) => passedOver(stage, first + index));
    const past = empty || reached > last || (end.key === 'outcome' && end.status === 'done');
    const missing = past ? unseen(end, stages) : null;
    let state: Chapter['state'] = reached >= first ? 'open' : 'wait';
    if (past) state = missing ? 'none' : 'done';
    const here = view >= first && view <= last;
    let to: Chapter['to'] = here && next > view && next <= last ? next : first;
    if (empty || reached < first) to = null;
    const waits = reached >= first && reached <= last && stages[reached].status === 'attention';
    const note = waits ? AWAITING : missing;
    return { label, to, state, here, note, part: here && !note && steps.length > 1 ? `Part ${view - first + 1} of ${steps.length}` : null };
  });
}

/** Why a step exists. These hold for every case, so they never depend on a record. */
export const WHY: Record<StageKey, string> = {
  received: 'Every case starts with a report. A report alone never sends a vehicle.',
  checks: 'A report with missing or impossible data stops here, before any AI reads it.',
  compared: 'When reports disagree, the system shows both and treats neither as false.',
  assessment: 'The AI only advises. It cannot send a vehicle.',
  rules: 'Fixed rules decide here, not the AI.',
  approval: 'A vehicle can only be sent after policy or a person approves.',
  units: 'The system records why each unit that it compared was chosen or not.',
  dispatch: 'A unit leaves only after an approval.',
  response: 'No real vehicle is tracked. Any movement on the map is simulated.',
  outcome: 'Every decision and every signature is written to the audit log.',
};

const REVIEWED: Partial<Record<OverrideType, string>> = {
  DISMISS_INCIDENT: 'A person closed the case',
  OVERRIDE_AUTOMATION_HOLD: 'A person lifted the hold',
};

function titleOf(item: Case, { key, status, time }: Stage): string {
  const { incident, ruling } = item;
  switch (key) {
    case 'received':
      return 'A report arrives';
    case 'checks':
      if (status === 'wait') return 'The report is not checked yet';
      return incident.validation_status === 'hard_rejected' ? 'The report failed the checks' : 'The report is checked';
    case 'compared':
      if (status === 'wait') return 'The reports are not compared yet';
      if (incident.report_count === 1) return 'There is only one report';
      return status === 'skip' ? 'There is no report to compare' : 'The reports are compared';
    case 'assessment':
      if (status === 'wait') return 'The AI has not answered yet';
      return status === 'skip' ? 'The AI did not run' : 'The AI gives advice';
    case 'rules':
      return status === 'wait' ? 'Policy has not decided yet' : 'Policy checks the case';
    case 'approval': {
      if (status === 'attention') return 'A person must decide';
      if (status === 'wait') return 'There is no decision yet';
      if (status === 'skip') return 'Nobody decided on this case';
      const signed = ruling?.override?.override_type;
      if (signed === 'ASSIGN_RESOURCES') return ruling?.assigned_resource_ids.length ? 'A person approved a response' : 'A person asked for a unit';
      if (signed) return REVIEWED[signed] ?? 'A person reviewed the case';
      return ruling?.priority === 'LOW' || ruling?.state === 'CONTENTION_ESCALATION' ? 'No rule asked for a hold' : 'Policy approved the response';
    }
    case 'units':
      if (status === 'attention') return 'No suitable unit is free';
      if (status === 'wait') return 'No unit is compared yet';
      if (status === 'skip') return 'No unit is compared';
      return comparisonRecord(item)?.unit_review?.units.some((unit) => unit.selected) ? 'A unit is chosen' : 'No unit is chosen';
    case 'dispatch':
      if (status === 'attention') return 'The unit cannot move';
      if (status === 'stopped') return 'The trip was stopped';
      if (status === 'wait' || status === 'skip') return 'No unit is sent';
      // Only a recorded departure has a time.
      return status === 'done' && time ? 'The unit leaves' : 'A unit is assigned';
    case 'response':
      if (status === 'now') return item.status === 'on_scene' ? 'Help has arrived' : 'Help is on the way';
      if (status === 'done') return 'Help arrived';
      if (status === 'none') return 'Movement is not shown';
      if (status === 'stopped') return 'The response was stopped';
      return status === 'skip' ? 'There is no response to follow' : 'The response has not started';
    case 'outcome':
      return status === 'done' ? 'The case is closed' : 'The case is open';
  }
}

export function tell(item: Case, stage: Stage): { title: string; text: string } {
  const { incident, ruling, policy } = item;
  const told = { title: titleOf(item, stage), text: stage.text };
  if (stage.key === 'received' && !isUnreadable(incident)) {
    const kind = words(incident.incident_type);
    const zone = ZONE_GEO.find(({ id }) => id === incident.zone)?.name ?? incident.zone;
    // The other reports follow in the step that compares them.
    return { ...told, text: `${incident.source_ids[0] ?? 'A source'} reports ${kind === 'accident' ? 'an' : 'a'} ${kind} in ${zone}.` };
  }
  if (stage.key === 'compared' && stage.warnings.length) return { ...told, title: 'The reports disagree' };
  if (stage.key === 'rules' && policy?.state === 'HOLD_FOR_HUMAN') {
    // The sentence is about this moment, so it goes when a person has signed.
    if (item.status === 'held' && !ruling?.override) return { title: 'Dispatch is on hold', text: whatNow(item, null).text };
    return { ...told, title: 'Dispatch was put on hold' };
  }
  if (stage.key === 'approval' && item.status === 'held' && !ruling?.override) return { ...told, text: 'Nobody has decided yet.' };
  return told;
}

/**
 * What this step changes on the map, in one line. Before policy decides, the incident has no priority there.
 * `gone`: a unit has left its station, which stays true when someone looks back at an earlier step.
 */
export function onMap(item: Case, stage: Stage, { gone, routed }: { gone: boolean; routed: boolean }): string {
  const title = `${tell(item, stage).title}.`;
  const judged = judgedRecord(item);
  switch (stage.key) {
    case 'received':
    case 'checks':
    case 'compared':
      return `${title} No priority yet.`;
    case 'assessment': {
      const advice = stage.status === 'done' && item.policy?.laya?.status === 'ok' ? item.policy.laya.suggested_priority : null;
      return `${advice ? `AI suggests ${words(advice)} priority.` : title} It is not decided yet.`;
    }
    case 'rules':
      return judged && stage.status === 'done' ? `Policy set ${words(judged.priority)} priority${isHeld(judged) ? ' and stopped dispatch' : ''}.` : title;
    case 'approval':
      return gone || item.status === 'closed' ? title : `${title} No unit moves yet.`;
    case 'units':
      return routed ? `${title} The line on the map is its route.` : title;
    default:
      return title;
  }
}

/** The next step that is recommended while policy holds a case, and who recommends it. */
export function recommended({ policy }: Case): string | null {
  if (policy?.state !== 'HOLD_FOR_HUMAN') return null;
  const { laya } = policy;
  if (laya?.status !== 'ok') return 'Policy requires that a person reviews this case. Laya gave no usable advice.';
  return laya.suggested_needs_human_review
    ? 'Laya recommends that a person reviews this case. Policy requires it.'
    : 'Policy requires that a person reviews this case. Laya did not ask for it.';
}

/** Equal times would look as if nobody had to think. */
export function sameTimeNote({ ruling, policy }: Case): string | null {
  if (!ruling?.override || !policy || Date.parse(ruling.override.timestamp) !== Date.parse(policy.decision_time_simulated)) return null;
  return 'The simulation clock did not move between the decision of policy and this one, so both carry the same time.';
}

export interface Scenario {
  name: string;
  about: string;
  report: { incident_type: IncidentType; zone: Zone; severity: string; lat: number; lon: number; source_id: string; notes: string; multi_report?: boolean };
}
/** Both places lie on the simulated road network, so an approved unit can drive there. */
export const SCENARIOS: Record<'A' | 'B', Scenario> = {
  A: {
    name: 'Verified emergency',
    about: 'A fire in North Sector. Policy can approve the response by itself.',
    report: {
      incident_type: 'fire',
      zone: 'north',
      severity: 'severe',
      lat: 34.0325,
      lon: 71.5679,
      source_id: 'operator-01',
      notes: 'Smoke and flames from a shop. People are leaving the building.',
    },
  },
  B: {
    name: 'Reports disagree',
    about: 'Two reports of one accident do not match, so a person must decide.',
    report: {
      incident_type: 'accident',
      zone: 'central',
      severity: 'moderate',
      lat: 34.007,
      lon: 71.575,
      source_id: 'operator-01',
      notes: 'Two cars have collided at a junction.',
      multi_report: true,
    },
  },
};

export interface Show {
  id: string;
  /** Incident ids start again in every session. Decision ids never do. Null when the case had no decision. */
  decisionId: string | null;
  /** The session that the Presenter started, so that it may hold its clock. Null when it only follows a case. */
  session: number | null;
  /** The session on screen when the Presenter started its own. */
  before?: number;
}

/** Whether the data on screen is from the session that the Presenter started, from before it, or from another one. */
export function standing({ session, before }: Show, current: number | undefined): 'own' | 'loading' | 'other' {
  if (session === null || current === undefined) return 'other';
  if (current === session) return 'own';
  return before !== undefined && current >= before && current < session ? 'loading' : 'other';
}

export const findShown = (cases: readonly Case[], { id, decisionId }: Show) =>
  cases.find(
    ({ incident, history }) =>
      incident.incident_id === id && (!decisionId || history.some((record) => record.decision_id === decisionId)),
  );

/** At this speed, with the traffic of the default session, the unit of scenario A drives for about 46 seconds and that of scenario B for about 9. */
const SPEED = 4;

/**
 * The order matters. A unit is reserved with the report, and it leaves as soon as travel is on and the
 * clock runs. So the clock stops first, and travel stays off when that fails.
 */
export async function startScenario(
  client: Pick<typeof api, 'startSimulation' | 'injectIncident' | 'pauseSimulation' | 'resumeSimulation' | 'setExecutionSpeed'>,
  { report }: Scenario,
  { supported }: { supported: boolean },
): Promise<Show> {
  if (supported) await client.startSimulation();
  const { incident_id: id, decision_ids: decisions } = await client.injectIncident(report).catch((failure: unknown) => {
    // Someone else stopped that clock, so it is not for the Presenter to start.
    if (/simulation paused/.test(String(failure))) throw new Error('This session is paused, so it accepts no reports. Resume it in Settings, then try again.');
    throw failure;
  });
  if (!id) throw new Error('The backend did not return an incident. Try again.');
  const show = { id, decisionId: decisions.at(-1) ?? null };
  if (!supported) return { ...show, session: null };
  await client.pauseSimulation();
  try {
    const { session } = await client.setExecutionSpeed(SPEED);
    return { ...show, session };
  } catch (failure) {
    // Nobody presents this session, so its clock must not stay stopped.
    await client.resumeSimulation().catch(() => {
      throw new Error(`${failure instanceof Error ? failure.message : String(failure)}. The simulation clock is still stopped. Resume it in Settings.`);
    });
    throw failure;
  }
}
