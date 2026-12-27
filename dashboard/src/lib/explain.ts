import type { DecisionRecord, ExecutionStage, ExecutionUnit, ResourceType, UnitAssessment } from '../types/api';
import { RESOURCE_TYPE_LABEL } from '../components/ops/opsData';
import { isHeld, modelsRan, reportsDisagree, type Case } from './cases';
import { primaryReason } from './primaryReason';

/** Lowest overall confidence at which policy may act without a person (`jevcity/decision_engine`). */
export const CONFIDENCE_GATE = 0.6;

/** Plain wording for each policy rule. The rule id stays visible next to it. */
const RULES: Record<string, string> = {
  'R-AUTO-APPROVE-01': 'No rule asked for a hold. Above Low priority, this allows a response.',
  'R-CONTENTION-ESCALATE-01': 'A needed unit was not free. Policy escalates instead of claiming that it was sent.',
  'R-DATA-QUALITY-HOLD-01': 'The report data looks unusual or contradictory, so a person must check it.',
  'R-ECO-ELECTRIC-FIRST-01': 'The Eco policy is active. The free unit with the highest eco score is chosen.',
  'R-EQUITY-UNSERVED-01': 'The Equity policy is active. Priority went up one step for an underserved zone.',
  'R-INPUT-REJECT-01': 'The report failed validation and was not used.',
  'R-INV-5-CRITICAL-NEEDS-TWO-SIGNALS-01': 'Critical needs two independent model signals and clean data. Priority was lowered to High.',
  'R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01': 'Laya suggested Critical, but too few model signals support it. Policy did not follow.',
  'R-LAYA-FALLBACK-POLICY-ONLY-01': 'Laya gave no usable advice, so only the fixed rules were used.',
  'R-LAYA-HUMAN-REVIEW-SUGGESTED-01': 'Laya asked for a person to review this case.',
  'R-LAYA-LOW-ANSWER-CONFIDENCE-01': 'Laya scored its own priority answer too low to act on.',
  'R-LAYA-MODEL-DEGRADED-01': 'The decision was made without Laya and is marked as degraded.',
  'R-LOCATION-OUTSIDE-SERVICE-AREA-01': 'The location is outside the service area, so a person must check it.',
  'R-LOW-CONFIDENCE-HOLD-01': 'Overall confidence is below 0.60, so a person must check it.',
  'R-MODEL-FAILURE-HOLD-01': 'A model signal is missing, so a person must check it.',
  'R-OVERRIDE-01': 'A person changed the decision.',
  'R-OPERATOR-STOP-HOLD-01': 'A person stopped this case, and a new report does not lift that.',
  'R-OPERATOR-PRIORITY-01': 'A person set the priority, and a new report does not change it.',
  'R-TRUST-DOWNWEIGHT-01': 'The report sources scored low on trust, so priority went down one step, unless it was already Low.',
};
export const ruleText = (id: string) => RULES[id] ?? 'No plain description yet. See the full technical record.';
/** For a list to choose from, where two rules without a description must not look the same. */
export const ruleName = (id: string) => RULES[id] ?? id;

/**
 * The rules that stop a dispatch, most useful for the operator first. The record also lists rules
 * and reasons that only changed the priority, and those come first there.
 */
const HOLD_CAUSE: Record<string, string> = {
  'R-MODEL-FAILURE-HOLD-01': 'a model signal is missing',
  'R-OPERATOR-STOP-HOLD-01': 'a person stopped this case',
  'R-LOCATION-OUTSIDE-SERVICE-AREA-01': 'the location is outside the service area',
  'R-DATA-QUALITY-HOLD-01': 'the report data looks unusual or contradictory',
  'R-LOW-CONFIDENCE-HOLD-01': `overall confidence is below ${CONFIDENCE_GATE.toFixed(2)}`,
  'R-LAYA-HUMAN-REVIEW-SUGGESTED-01': 'Laya asked for a person',
  'R-LAYA-LOW-ANSWER-CONFIDENCE-01': 'Laya scored its own answer too low',
};
export const holdRules = (decision: Pick<DecisionRecord, 'matched_rules'>) =>
  Object.keys(HOLD_CAUSE).filter((rule) => decision.matched_rules.includes(rule));
export const holdCauses = (decision: Pick<DecisionRecord, 'matched_rules'>) =>
  list(holdRules(decision).map((rule) => HOLD_CAUSE[rule]));

export const typeName = (type: ResourceType) => RESOURCE_TYPE_LABEL[type].toLowerCase();
export const unitName = (id: string, type: ResourceType) => `${RESOURCE_TYPE_LABEL[type]} ${id.toUpperCase()}`;
export const list = (items: string[]) =>
  items.length < 2 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
/** Why units that are assigned do not move. */
export function whyStopped(movement: readonly ExecutionUnit[]): string {
  const at = (phase: ExecutionStage) => movement.filter((unit) => unit.phase === phase).map((unit) => unitName(unit.resource_id, unit.category));
  const noRoute = at('route_unavailable');
  const cancelled = at('cancelled');
  if (!cancelled.length) return 'The simulation found no road route to this place.';
  if (!noRoute.length) return 'The simulated trip was stopped.';
  return `The simulation found no road route for ${list(noRoute)}. The simulated trip of ${list(cancelled)} was stopped.`;
}
const unitsOf = (units: Pick<UnitAssessment, 'resource_id' | 'type'>[]) =>
  list(units.map((unit) => unitName(unit.resource_id, unit.type)));

export interface Explanation {
  question: string;
  answer: string;
}

/**
 * What policy recommended and why, in its own voice. This reads only the record that policy wrote,
 * so the answer stays the same after a person changed the decision or the case closed.
 */
function policyAnswer(policy: DecisionRecord): { recommended: string; why: string } {
  const wanted = policy.recommended_resources.map(typeName);
  const chosen = policy.unit_review?.units.filter((unit) => unit.selected) ?? [];
  if (policy.state === 'REJECTED_INPUT')
    return {
      recommended: 'Do not act on this report until a person has checked it.',
      why: 'The report failed the input checks, so policy did not use it.',
    };
  if (isHeld(policy)) {
    const causes = holdCauses(policy);
    return {
      // Policy recommends no unit during a hold. The type on the record is the advice of Laya.
      recommended: 'Hold dispatch until a person checks the case.' + (wanted.length ? ` Laya suggested ${list(wanted)}.` : ''),
      why: causes ? `Policy stopped the dispatch because ${causes}.` : (primaryReason(policy) ?? 'The record gives no reason.'),
    };
  }
  const alone = policy.matched_rules.includes('R-LAYA-FALLBACK-POLICY-ONLY-01')
    ? ' Laya gave no usable advice, so only the fixed rules were used.'
    : '';
  if (policy.state === 'CONTENTION_ESCALATION')
    return {
      recommended: wanted.length ? `Send ${wanted.join(' or ')}. None was free.` : 'Send a unit. None was free.',
      why: `No rule asked for a hold, but no suitable unit was free.${alone}`,
    };
  if (policy.priority === 'LOW' && !chosen.length)
    return { recommended: 'Record the incident and send no unit.', why: `Policy sends no unit at Low priority.${alone}` };
  const priority = policy.priority[0] + policy.priority.slice(1).toLowerCase();
  let recommended = 'No response was recommended.';
  if (chosen.length) recommended = `Send ${unitsOf(chosen)}.`;
  else if (wanted.length) recommended = `Send ${wanted.join(' or ')}. No unit was chosen.`;
  return { recommended, why: `No rule asked for a hold, so policy approved a response at ${priority} priority.${alone}` };
}

/**
 * The six things an operator may ask about a recommendation, answered only from the recorded
 * decision. Where the record holds no answer, the text says so instead of filling the gap.
 */
export function explainCase(item: Case, layaMode?: string): Explanation[] {
  const { decision, incident, units, status } = item;
  if (!decision) return [];
  const review = decision.unit_review;
  const others = review?.units.filter((unit) => !unit.selected && unit.status === 'available') ?? [];
  const ruling = item.ruling ?? decision;
  const policy = item.policy ?? decision;
  const person = ruling.override;
  // A priority change does not replace the decision, so its reason is added at the end.
  const change = decision !== ruling ? decision.override : null;
  const waiting = status === 'held' || status === 'rejected';

  const { recommended, why: policyWhy } = policyAnswer(policy);
  let why = policyWhy;
  if (person) why += ` ${person.operator_id} then changed the decision: “${person.reason}”`;
  if (change) why += ` ${change.operator_id} then changed the priority: “${change.reason}”`;

  const basis = [incident.report_count === 1 ? 'one report' : `${incident.report_count} reports`];
  if (decision.signals.severity.status === 'ok') basis.push('the severity classifier');
  if (decision.signals.traffic.status === 'ok') basis.push('the traffic model');
  basis.push('the data-quality check');
  if (decision.laya?.status === 'ok') basis.push('Laya’s advice');
  if (policy.unit_review) basis.push('unit availability');

  let alternatives = 'The record lists none.';
  if (status === 'rejected') alternatives = 'Report the incident again if it is real, or close this one.';
  else if (status === 'held')
    alternatives = units.length ? 'Change the decision, or reject the report and close it.' : 'Approve a response, or reject the report and close it.';
  else if (status === 'no_dispatch') alternatives = 'A person can send a unit anyway.';
  else if (others.length) alternatives = `Also free: ${unitsOf(others)}.`;
  else if (review) alternatives = 'No other suitable unit was free.';

  const limits = ['Unit positions and availability are simulated.'];
  if (reportsDisagree(item)) limits.unshift('The system cannot tell which report is right.');
  if (review?.ranking === 'zone_then_id') limits.push('No road times were available, so units were ranked by zone.');
  if (review?.ranking === 'road_time') limits.push('Road times assume free-flowing traffic.');
  if (decision.laya && layaMode === 'mock')
    limits.push('Laya is in demonstration mode now, where the score is a fixed test value. The record does not say which mode gave this answer.');

  let approval = 'No. Policy allows this response. A person can still change it.';
  if (status === 'closed') approval = 'No. The case is closed.';
  else if (waiting) approval = 'Yes. No unit moves until a person decides.';
  else if (status === 'shortage') approval = `Yes. ${units.length ? 'No other suitable unit was free' : 'No suitable unit was free'}, so a person must act.`;
  else if (status === 'no_unit') approval = 'Yes. No unit is on its way, so a person must act.';
  else if (status === 'stuck') approval = 'Yes. A unit is assigned but cannot move, so a person must close the case.';
  else if (person) approval = `A person already decided. ${person.operator_id} wrote: “${person.reason}”`;
  else if (status === 'no_dispatch') approval = 'No. Policy sends no unit at Low priority. A person can still send one.';

  return [
    { question: 'What was recommended?', answer: recommended },
    { question: 'Why?', answer: why },
    {
      question: 'What is it based on?',
      answer:
        policy.state === 'REJECTED_INPUT'
          ? modelsRan(policy)
            ? 'Only the input checks. The models also ran, but policy did not use their answers.'
            : 'Only the input checks. The models and Laya did not run on this report.'
          : `It used ${list(basis)}, then the fixed policy rules.`,
    },
    { question: 'What else was possible?', answer: alternatives },
    { question: 'What are the limits?', answer: limits.join(' ') },
    { question: 'Does a person need to approve?', answer: approval },
  ];
}
