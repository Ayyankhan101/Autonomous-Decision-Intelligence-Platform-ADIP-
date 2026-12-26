import { unitReviewView } from '../components/unitReview';
import type { AuditEntry, DecisionRecord, ExecutionSnapshot, ExecutionStage, IncidentDetail, OverrideType } from '../types/api';
import { assessedRecord, comparisonRecord, conflictsIn, isHeld, judgedRecord, modelsRan, type Case } from './cases';
import { holdCauses, list, typeName, unitName, whyStopped } from './explain';
import { isUnreadable, reportsLoaded, warningText } from './reports';
import { outcome, words } from './story';
import { clockTime } from './time';

/**
 * The steps from a report to its outcome, in the order in which the backend works: the policy rules
 * run first, and units are compared only when nothing holds the case. Change the order here only.
 */
export const STAGE_ORDER = [
  'received',
  'checks',
  'compared',
  'assessment',
  'rules',
  'approval',
  'units',
  'dispatch',
  'response',
  'outcome',
] as const;
export type StageKey = (typeof STAGE_ORDER)[number];

/**
 * The seven stages that every page shows. A stage with two steps has two parts: the steps of stage 4 are 4.1 and 4.2.
 * This is the only grouping: the timeline, the counter and the lists of steps all read it.
 */
export const STAGE_GROUPS: { label: string; steps: StageKey[] }[] = [
  { label: 'Report', steps: ['received'] },
  { label: 'Verification', steps: ['checks', 'compared'] },
  { label: 'Analysis', steps: ['assessment'] },
  { label: 'Decision', steps: ['rules', 'approval'] },
  { label: 'Dispatch', steps: ['units', 'dispatch'] },
  { label: 'Travel', steps: ['response'] },
  { label: 'Resolution', steps: ['outcome'] },
];
/** Where a step stands: its stage, its part of that stage, and how many parts there are. All count from 1. */
export function stagePlace(key: StageKey) {
  const index = STAGE_GROUPS.findIndex(({ steps }) => steps.includes(key));
  const { label, steps } = STAGE_GROUPS[index];
  return { stage: index + 1, label, part: steps.indexOf(key) + 1, parts: steps.length };
}
/** The number of a step: "3", or "4.2" for the second part of stage 4. */
export function stageCode(key: StageKey): string {
  const { stage, part, parts } = stagePlace(key);
  return parts > 1 ? `${stage}.${part}` : String(stage);
}

export type StageStatus = 'done' | 'now' | 'attention' | 'wait' | 'stopped' | 'skip' | 'none';
export const STAGE_STATUS_LABEL: Record<StageStatus, string> = {
  done: 'Done',
  now: 'In progress',
  attention: 'Needs attention',
  wait: 'Not started',
  stopped: 'Stopped',
  skip: 'Skipped',
  none: 'Not recorded',
};

export interface Stage {
  key: StageKey;
  /** The position among all steps, from 1. People see `code`. */
  number: number;
  code: string;
  label: string;
  status: StageStatus;
  /** One plain sentence or two. */
  text: string;
  time: string | null;
  /** The decision whose single recorded time this step uses. */
  timeOf: string | null;
  warnings: string[];
  /** At most three short lines. The sections of the case panel hold the full evidence. */
  facts: string[];
}

export interface StageInput {
  execution?: ExecutionSnapshot | null;
  /** Live feeds are on, so units are not simulated and no vehicle tracking is connected. */
  live?: boolean;
  /** The audit records of this case, newest first. */
  audit?: AuditEntry[];
  detail?: IncidentDetail | null;
}

/** What a stage found. A stage takes its time either from `time` or from the decision in `record`. */
interface Found {
  label?: string;
  status: StageStatus;
  text: string;
  time?: string | null;
  record?: DecisionRecord | null;
  warnings?: string[];
  facts?: (string | false | null | undefined)[];
}

const LABEL: Record<StageKey, string> = {
  received: 'Report received',
  checks: 'Input checks',
  compared: 'Reports compared',
  assessment: 'AI assessment',
  rules: 'Policy rules',
  approval: 'Approval or human review',
  units: 'Units compared',
  dispatch: 'Departure',
  response: 'Travel and response',
  outcome: 'Outcome',
};

/** What `encode.py` and `state_builder.py` give to the models and to Laya. */
export const MODELS_READ =
  'The classifier and the traffic model read the first report and the number of reports. Laya reads the first report, their results and the result of the data-quality check, which compares all reports.';

const plural = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? '' : 's'}`;
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);
const names = (units: { resource_id: string; type: Parameters<typeof unitName>[1] }[]) =>
  list(units.map((unit) => unitName(unit.resource_id, unit.type)));
const are = (units: readonly unknown[]) => (units.length > 1 ? 'are' : 'is');

export function stagesOf(item: Case, { execution, live = false, audit = [], detail: loaded }: StageInput = {}): Stage[] {
  const { incident, history, decision, ruling, policy, units, movement, status } = item;
  const closed = status === 'closed';
  const unreadable = isUnreadable(incident);
  const detail = reportsLoaded(incident, loaded) ? loaded : null;
  const rejected = incident.validation_status === 'hard_rejected' || policy?.state === 'REJECTED_INPUT';

  // After a rejected report every new record is a rejection, so the evidence is in an earlier one.
  const assessed = assessedRecord(item);
  const judged = judgedRecord(item);
  const origin = (record: DecisionRecord) =>
    policy &&
    history.indexOf(record) < history.indexOf(policy) &&
    `This is from the decision at ${clockTime(record.override?.timestamp ?? record.decision_time_simulated)}, before a report was rejected.`;

  const NOT_YET: Found = { status: 'wait', text: 'No result is recorded yet.' };

  const received = (): Found => {
    if (unreadable)
      return { status: 'done', text: 'A report arrived, but it could not be read. Its type, place and time are not used and not shown.' };
    const { report_count: reports, source_ids: sources } = incident;
    const usable = rejected ? 'usable ' : '';
    const newest = detail?.reports.at(-1)?.simulated_time;
    return {
      status: 'done',
      text: reports === 1 ? `One ${usable}report, from ${list(sources)}.` : `${reports} ${usable}reports from ${plural(sources.length, 'source')}.`,
      time: incident.first_seen_simulated,
      facts: [reports > 1 && newest && `The newest report is from ${clockTime(newest)}.`],
    };
  };

  const checks = (): Found => {
    if (rejected) {
      const errors = (detail?.validations ?? []).flatMap((result) => result.hard_errors);
      const lines = errors.map(({ code, message }) => `${capital((code.split('.').pop() ?? code).replaceAll('_', ' '))}: ${message}`);
      return {
        status: closed ? 'done' : 'attention',
        text: unreadable
          ? 'The report failed the input checks and was not used.'
          : 'A report of this case failed the input checks and was not used.',
        // A good report after it reaches the models, so it has a later record that is also a rejection.
        record: history.findLast((record) => !record.override && record.state === 'REJECTED_INPUT' && !modelsRan(record)) ?? policy,
        facts: lines.length > 3 ? [...lines.slice(0, 2), `And ${lines.length - 2} more problems.`] : lines,
      };
    }
    if (!policy) return NOT_YET;
    if (!detail) return { status: 'done', text: 'No failed check is recorded.', record: policy, facts: ['The result of each check is not loaded.'] };
    const warnings = detail.validations.flatMap((result) => {
      const position = detail.reports.findIndex((report) => report.event_id === result.event_id) + 1;
      const from = detail.reports.length > 1 && position ? `Report ${position}: ` : '';
      return result.soft_warnings.map((finding) => from + warningText(finding));
    });
    const passed = detail.reports.length === 1 ? 'The report passed the checks' : 'Every report passed the checks';
    return { status: 'done', text: `${passed}${warnings.length ? `, with ${plural(warnings.length, 'warning')}` : ''}.`, record: policy, warnings };
  };

  const compared = (): Found => {
    const record = assessed ?? judged;
    if (!record) return rejected ? { status: 'skip', text: 'There was no usable report to compare.' } : NOT_YET;
    const conflicts = conflictsIn(record);
    const facts = [origin(record)];
    if (conflicts.length)
      return {
        status: status === 'held' ? 'attention' : 'done',
        text: `${plural(incident.report_count, 'report')} ${incident.report_count === 1 ? 'was' : 'were'} compared.`,
        record,
        warnings: [`The reports disagree about ${list(conflicts)}. Neither is treated as false.`],
        facts,
      };
    if (incident.report_count === 1)
      return { status: 'skip', text: 'Only one report, so there is nothing to compare it with. No second source confirms it.', record, facts };
    return {
      status: 'done',
      text: `${incident.report_count} reports do not disagree about severity, zone, road or injuries. That does not prove them right.`,
      record,
      facts,
    };
  };

  const assessment = (): Found => {
    if (!assessed)
      return rejected ? { status: 'skip', text: 'The classifier, the traffic model and Laya did not run, because the report was not used.' } : NOT_YET;
    const { severity, traffic } = assessed.signals;
    const { laya } = assessed;
    const said: string[] = [];
    const warnings: string[] = [];
    if (severity.status === 'ok' && severity.prediction) said.push(`The classifier rates it ${words(severity.prediction)}.`);
    else warnings.push('The severity classifier gave no usable rating.');
    if (traffic.status !== 'ok') warnings.push('The traffic model gave no usable estimate.');
    if (laya?.status === 'ok' && laya.suggested_priority)
      said.push(
        `Laya suggests ${words(laya.suggested_priority)} priority and ${laya.suggested_needs_human_review ? 'asks for a person' : 'does not ask for a person'}.`,
      );
    else warnings.push('Laya gave no usable advice, so only the fixed rules were used.');
    return {
      status: status === 'held' && assessed.matched_rules.includes('R-MODEL-FAILURE-HOLD-01') ? 'attention' : 'done',
      text: said.join(' ') || 'No usable answer is recorded.',
      record: assessed,
      warnings,
      facts: [
        MODELS_READ,
        'The scores are under “AI assessment and policy decision”. A score is not a guarantee.',
        origin(assessed),
      ],
    };
  };

  const rules = (): Found => {
    if (!judged)
      return rejected && policy
        ? { status: 'done', text: 'Policy does not allow a response to a report that failed the input checks.', record: policy }
        : NOT_YET;
    const held = isHeld(judged);
    const facts = [held && `Policy set ${words(judged.priority)} priority.`, judged === policy && 'The rules are under “Policy rules that applied”.', origin(judged)];
    if (held) {
      const causes = holdCauses(judged);
      return { status: 'done', text: `Policy stopped automatic dispatch${causes && ` because ${causes}`}.`, record: judged, facts };
    }
    return {
      status: 'done',
      text:
        judged.priority === 'LOW'
          ? 'No rule asked for a hold. At Low priority, policy sends no unit.'
          : `No rule asked for a hold. Policy set ${words(judged.priority)} priority.`,
      record: judged,
      facts,
    };
  };

  /** What a person signed, in words that never promise more than the backend does. */
  const signed = (type: OverrideType, who: string): Pick<Found, 'status' | 'text'> => {
    const open: StageStatus = closed ? 'done' : 'attention';
    switch (type) {
      case 'ASSIGN_RESOURCES':
        if (ruling?.assigned_resource_ids.length) return { status: 'done', text: `${who} approved a response.` };
        return {
          status: 'done',
          text: `${who} asked for a unit.${ruling?.override?.previous_state === 'REJECTED_INPUT' ? ' None was assigned, because a report of this case was rejected.' : ''}`,
        };
      case 'DISMISS_INCIDENT':
        return { status: 'done', text: `${who} dismissed the case.` };
      case 'OVERRIDE_AUTOMATION_HOLD':
        return { status: status === 'no_unit' ? 'attention' : 'done', text: `${who} lifted the hold. This does not send a unit.` };
      case 'ESCALATE_TO_HUMAN':
        return { status: open, text: `${who} asked for another check.${closed ? '' : ' A person must still decide.'}` };
      case 'MARK_DATA_UNTRUSTED':
        return { status: open, text: `${who} marked the report data as untrusted.${closed ? '' : ' A person must check it.'}` };
      case 'CHANGE_PRIORITY':
        return { status: 'done', text: `${who} changed the priority.` };
    }
  };

  const approval = (): Found => {
    const person = ruling?.override;
    const change = decision !== ruling ? decision?.override : null;
    const overruled = person ? null : history.findLast(({ override }) => override && override.override_type !== 'CHANGE_PRIORITY')?.override;
    const facts = [
      overruled && `An earlier decision by ${overruled.operator_id} no longer counts, because policy decided again after it.`,
      change && decision && `${change.operator_id} changed the priority to ${words(decision.priority)} at ${clockTime(change.timestamp)}.`,
    ];
    if (person)
      return {
        label: 'Human review',
        ...signed(person.override_type, person.operator_id),
        time: person.timestamp,
        facts: [`Reason: “${person.reason}”`, policy && `The decision of policy stays on record: ${outcome[policy.state]}.`, ...facts],
      };
    if (rejected)
      return {
        label: 'Human review',
        status: closed ? 'skip' : 'attention',
        text: closed
          ? 'Nobody decided on this case before it closed.'
          : 'A rejected report stops automatic dispatch. Report the incident again if it is real, or close this case.',
        facts,
      };
    if (!ruling) return { status: 'wait', text: 'No decision is recorded.' };
    if (isHeld(ruling))
      return {
        label: 'Human review',
        status: closed ? 'skip' : 'attention',
        text: closed ? 'Nobody decided on this hold before the case closed.' : 'A person must decide. Nobody has decided yet.',
        facts,
      };
    // Nothing is approved while no unit is free, so this step then keeps its neutral name.
    if (ruling.state === 'CONTENTION_ESCALATION') return { status: 'done', text: 'No rule asked for a hold.', record: ruling, facts };
    const text =
      ruling.priority === 'LOW'
        ? 'No rule asked for a hold. At Low priority there is no dispatch to allow.'
        : 'Policy approved the response. No rule asked for a person.';
    return { label: 'Automatic approval', status: 'done', text, record: ruling, facts };
  };

  const comparison = comparisonRecord(item);
  const unitsCompared = (): Found => {
    if (!judged) return rejected ? { status: 'skip', text: 'No unit was compared, because the report was not used.' } : NOT_YET;
    if (!comparison?.unit_review) {
      if (closed) return { status: 'skip', text: 'No unit was compared for the last decision.' };
      return { status: 'wait', text: status === 'held' ? 'Units are compared only after a person approves a response.' : 'No unit comparison is recorded.' };
    }
    const { units: options, unavailable_types } = comparison.unit_review;
    const chosen = options.filter((unit) => unit.selected);
    const missing = unavailable_types.length ? `No ${unavailable_types.map(typeName).join(' or ')} was free.` : '';
    const text = [`${plural(options.length, 'unit')} ${options.length === 1 ? 'was' : 'were'} compared.`];
    if (chosen.length) text.push(`${names(chosen)} ${chosen.length > 1 ? 'were' : 'was'} chosen.`);
    else if (missing) text.push(missing);
    else text.push(comparison.priority === 'LOW' ? 'Policy chooses none at Low priority.' : 'None was chosen.');
    const { basis } = unitReviewView(comparison);
    return {
      status: status === 'shortage' ? 'attention' : 'done',
      text: text.join(' '),
      ...(comparison.override ? { time: comparison.override.timestamp } : { record: comparison }),
      warnings: chosen.length && missing ? [missing] : [],
      facts: [basis && `${basis.replace(/\.$/, '')}.`, 'The full list is under “Units compared”.', origin(comparison)],
    };
  };

  // A replay can use the id of an older incident again, but never the id of its decisions.
  const decisions = new Set(history.map((record) => record.decision_id));
  const events = execution?.events ?? [];
  const trips = events.filter((event) => event.incident_id === incident.incident_id && decisions.has(event.decision_id));
  const last = (...phases: ExecutionStage[]) => trips.findLast((event) => phases.includes(event.phase));
  const ids = (phase: ExecutionStage) => [...new Set(trips.filter((event) => event.phase === phase).map((event) => event.resource_id.toUpperCase()))];
  const lost = (events[0]?.sequence ?? 1) > 1 && 'The oldest movement records are no longer kept.';
  const everAssigned = history.findLast((record) => record.assigned_resource_ids.length)?.assigned_resource_ids ?? [];
  const reserved = units.length ? [`${names(units)} ${are(units)} still reserved from an earlier decision, but not moving.`] : [];
  const unseen = live ? 'No vehicle tracking is connected, so movement is not shown.' : 'Simulated travel is off, so movement is not shown.';

  // A new hold stops a trip that has started. Its unit did leave, so the steps must not say "Not started".
  const halted = [...new Set(trips.filter((event) => event.phase === 'dispatched').map((event) => event.resource_id))].filter(
    (id) => trips.findLast((event) => event.resource_id === id)?.phase === 'cancelled',
  );
  const haltedAt = halted.length
    ? `${list(halted.map((id) => id.toUpperCase()))} left the station in the simulation. The trip was then stopped.`
    : null;

  const dispatch = (): Found => {
    if (haltedAt && ['held', 'shortage', 'rejected', 'no_unit'].includes(status))
      return { status: 'stopped', text: haltedAt, time: last('cancelled')?.time, warnings: reserved };
    switch (status) {
      case 'assessing':
        return { status: 'wait', text: 'No unit has been sent.' };
      case 'held':
      case 'shortage':
        return { status: 'wait', text: 'No unit is on its way.', warnings: reserved };
      case 'rejected':
        return { status: units.length ? 'wait' : 'skip', text: 'No unit is on its way.', warnings: reserved };
      case 'no_unit':
        return { status: 'wait', text: 'No unit is reserved for this case.' };
      case 'no_dispatch':
        return { status: 'skip', text: 'Policy sends no unit at Low priority. A person can still send one.' };
      case 'stuck': {
        const stopped = movement.filter((unit) => unit.phase === 'route_unavailable' || unit.phase === 'cancelled');
        return {
          status: 'attention',
          text: `${names(stopped.map(({ resource_id, category }) => ({ resource_id, type: category })))} ${are(stopped)} assigned but cannot move.`,
          time: last('route_unavailable', 'cancelled')?.time,
          facts: [whyStopped(movement), haltedAt],
        };
      }
      case 'assigned': {
        const text = `${names(units)} ${are(units)} assigned.`;
        if (movement.length) return { status: 'now', text: `${text} Simulated dispatch follows.` };
        if (execution?.enabled) return { status: 'now', text: `${text} No simulated trip has started.` };
        return { status: 'done', text, facts: [unseen] };
      }
      case 'travelling':
      case 'on_scene': {
        const gone = units.filter((unit) => movement.some((trip) => trip.resource_id === unit.resource_id && trip.phase !== 'assigned'));
        return { status: 'done', text: `${names(gone)} left the station in the simulation.`, time: last('dispatched')?.time };
      }
      case 'closed': {
        const left = ids('dispatched');
        if (left.length) return { status: 'done', text: `${list(left)} left the station in the simulation.`, time: last('dispatched')?.time };
        if (!everAssigned.length) return { status: 'skip', text: 'No unit was sent.' };
        return {
          status: 'done',
          text: `${list(everAssigned.map((id) => id.toUpperCase()))} ${everAssigned.length > 1 ? 'were' : 'was'} assigned.`,
          facts: ['No departure is recorded.', lost],
        };
      }
    }
  };

  const response = (): Found => {
    const cutShort = halted.filter((id) => trips.some((event) => event.resource_id === id && event.phase === 'arrived'));
    if (cutShort.length && ['held', 'shortage', 'rejected', 'no_unit', 'stuck'].includes(status))
      return {
        status: 'stopped',
        text: `${list(cutShort.map((id) => id.toUpperCase()))} arrived in the simulation. The response was then stopped.`,
        time: last('cancelled')?.time,
      };
    switch (status) {
      case 'on_scene':
        return { status: 'now', text: `${names(units)} ${are(units)} on scene. The simulated response is in progress.`, time: last('arrived')?.time };
      case 'travelling': {
        const there = units.filter((unit) =>
          movement.some((trip) => trip.resource_id === unit.resource_id && (trip.phase === 'arrived' || trip.phase === 'responding')),
        );
        const coming = units.filter((unit) => !there.includes(unit));
        return {
          status: 'now',
          text: `${names(coming)} ${are(coming)} on the way.`,
          facts: ['Simulated movement, not GPS.', there.length > 0 && `Already on scene: ${names(there)}.`],
        };
      }
      case 'assigned':
        return execution?.enabled ? { status: 'wait', text: 'It starts when the unit arrives.' } : { status: 'none', text: unseen };
      case 'stuck':
        return { status: 'wait', text: 'It cannot start while the unit does not move.' };
      case 'no_dispatch':
        return { status: 'skip', text: 'No unit was sent, so there is no response to follow.' };
      case 'rejected':
        return { status: units.length ? 'wait' : 'skip', text: 'No unit is on its way, so there is no response to follow.' };
      case 'closed': {
        const arrived = ids('arrived');
        if (arrived.length) return { status: 'done', text: `${list(arrived)} arrived in the simulation.`, time: last('arrived')?.time };
        if (everAssigned.length) return { status: 'none', text: 'No arrival is recorded.', facts: [lost] };
        return { status: 'skip', text: 'No unit was sent, so there was no response to follow.' };
      }
      default:
        return { status: 'wait', text: 'It starts when a unit arrives.' };
    }
  };

  const ended = (): Found => {
    if (!closed)
      return { status: 'wait', text: rejected || status === 'stuck' ? 'The case stays open until a person closes it.' : 'The case is open.' };
    const back = movement.filter((unit) => unit.phase === 'returning').map(({ resource_id, category }) => ({ resource_id, type: category }));
    const returning = back.length > 0 && `${names(back)} ${are(back)} returning and not free yet.`;
    const entry = audit.find((record) => record.action === 'INCIDENT_RESOLVED');
    if (entry && entry.actor !== 'system') return { status: 'done', text: `${entry.actor} closed the case.`, time: entry.timestamp, facts: [`Reason: “${entry.reason}”`, returning] };
    const override = decision?.override;
    if (override?.override_type === 'DISMISS_INCIDENT')
      return {
        status: 'done',
        text: `${override.operator_id} dismissed the case.`,
        time: override.timestamp,
        facts: [`Reason: “${override.reason}”`, returning],
      };
    const finished = last('resolved')?.time ?? entry?.timestamp;
    if (finished) return { status: 'done', text: 'The simulated response ended, so the case closed by itself.', time: finished, facts: [returning] };
    return { status: 'done', text: 'The case is closed. Who closed it is not among the newest audit records.', facts: [returning] };
  };

  const found: Record<StageKey, Found> = {
    received: received(),
    checks: checks(),
    compared: compared(),
    assessment: assessment(),
    rules: rules(),
    approval: approval(),
    units: unitsCompared(),
    dispatch: dispatch(),
    response: response(),
    outcome: ended(),
  };
  return STAGE_ORDER.map((key, index) => {
    const { label, status: state, text, time, record, warnings = [], facts = [] } = found[key];
    return {
      key,
      number: index + 1,
      code: stageCode(key),
      label: label ?? LABEL[key],
      status: state,
      text,
      time: time ?? record?.decision_time_simulated ?? null,
      timeOf: record?.decision_id ?? null,
      warnings,
      facts: facts.filter((line): line is string => !!line),
    };
  });
}

/** The step the case stands at: the last one that needs a person, or else the first one that is not finished. */
export const currentStage = (stages: readonly Stage[]): Stage =>
  stages.findLast((stage) => stage.status === 'attention') ??
  stages.find((stage) => stage.status === 'now') ??
  stages.find((stage) => stage.status === 'wait') ??
  stages[stages.length - 1];

export function progressSummary(stages: readonly Stage[]): string {
  const { code, label, status } = currentStage(stages);
  const warnings = stages.reduce((sum, stage) => sum + stage.warnings.length, 0);
  const text = `step ${code}, ${label}, ${STAGE_STATUS_LABEL[status].toLowerCase()}`;
  return warnings ? `${text}, ${plural(warnings, 'warning')}` : text;
}

/** One decision has one recorded time, so several steps show the same time. This says which ones. */
export function sharedTimes(stages: readonly Stage[]): string[] {
  const groups = new Map<string, number[]>();
  for (const { timeOf, number } of stages) if (timeOf) groups.set(timeOf, [...(groups.get(timeOf) ?? []), number]);
  return [...groups.values()]
    .filter((numbers) => numbers.length > 1)
    .map((numbers) => {
      const unbroken = numbers.length > 2 && numbers[numbers.length - 1] - numbers[0] === numbers.length - 1;
      const codes = numbers.map((number) => stages[number - 1].code);
      const steps = unbroken ? `${codes[0]} to ${codes[codes.length - 1]}` : list(codes);
      return `Steps ${steps} share one recorded time, because the whole decision is one record.`;
    });
}
