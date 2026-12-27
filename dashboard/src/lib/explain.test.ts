import { describe, expect, it } from 'vitest';
import type { DecisionRecord, IncidentRecord, Resource } from '../types/api';
import { buildCases } from './cases';
import { explainCase, ruleText } from './explain';

const incident = { incident_id: 'a', lifecycle: 'validated', report_count: 1 } as IncidentRecord;
const base = {
  incident_id: 'a',
  dry_run: false,
  state: 'AUTO_APPROVED',
  priority: 'HIGH',
  matched_rules: ['R-AUTO-APPROVE-01'],
  reasons: ['Automated decision approved at HIGH priority.'],
  recommended_resources: ['fire_truck'],
  signals: {
    severity: { status: 'ok' },
    traffic: { status: 'ok' },
    data_quality: { reasons: [] },
  },
  laya: { status: 'ok' },
  unit_review: {
    ranking: 'zone_then_id',
    units: [
      { resource_id: 'fire-01', type: 'fire_truck', selected: true, status: 'available' },
      { resource_id: 'fire-02', type: 'fire_truck', selected: false, status: 'available' },
      { resource_id: 'fire-03', type: 'fire_truck', selected: false, status: 'busy' },
    ],
  },
};
/** What the backend writes when the first report never reached the models. */
const notRun = { laya: null, signals: { severity: { status: 'invalid_input' }, traffic: { status: 'invalid_input' }, data_quality: { reasons: [] } } };
const held = { resource_id: 'fire-01', type: 'fire_truck', status: 'assigned', assigned_incident_id: 'a' } as Resource;
const answers = (more: object = {}, resources: Resource[] = [held], inc: IncidentRecord = incident) => {
  const [item] = buildCases([inc], [{ ...base, ...more } as unknown as DecisionRecord], resources);
  return explainCase(item, 'mock').map((entry) => entry.answer);
};

describe('explaining a recommendation', () => {
  it('names the chosen unit, the free alternatives and the limits of the ranking', () => {
    const [what, why, basis, other, limits, approval] = answers();
    expect(what).toBe('Send Fire Truck FIRE-01.');
    expect(why).toBe('No rule asked for a hold, so policy approved a response at High priority.');
    expect(basis).toContain('one report, the severity classifier');
    expect(other).toBe('Also free: Fire Truck FIRE-02.');
    expect(limits).toContain('No road times were available');
    expect(limits).toContain('demonstration mode');
    expect(approval).toMatch(/^No\./);
  });

  it('says a held case waits for a person and does not choose between reports', () => {
    const [what, , , other, limits, approval] = answers(
      {
        state: 'HOLD_FOR_HUMAN',
        unit_review: null,
        signals: { ...base.signals, data_quality: { reasons: ['conflicting_injury_count'] } },
      },
      [],
      { ...incident, report_count: 2 },
    );
    expect(what).toContain('Hold dispatch');
    expect(other).toContain('reject the report');
    expect(limits).toContain('cannot tell which report is right');
    expect(approval).toBe('Yes. No unit moves until a person decides.');
  });

  it('never claims a response is allowed when no unit is held', () => {
    expect(answers({}, [])[5]).toContain('No unit is on its way');
  });

  it('still asks for a person when only the priority of a held case was changed', () => {
    const records = [
      { ...base, state: 'HOLD_FOR_HUMAN' },
      { ...base, state: 'OVERRIDE_ACTIVE', override: { override_type: 'CHANGE_PRIORITY', operator_id: 'op-1', reason: 'r' } },
    ] as unknown as DecisionRecord[];
    const [item] = buildCases([incident], records, []);
    expect(explainCase(item, 'mock')[5].answer).toMatch(/^Yes\./);
  });

  it('keeps what policy recommended apart from what a person then did', () => {
    const override = { override_type: 'ASSIGN_RESOURCES', operator_id: 'op-1', reason: 'Caller confirmed.' };
    const records = [
      { ...base, state: 'HOLD_FOR_HUMAN', matched_rules: ['R-DATA-QUALITY-HOLD-01'], unit_review: null },
      { ...base, state: 'OVERRIDE_ACTIVE', override },
    ] as unknown as DecisionRecord[];
    const [item] = buildCases([incident], records, [held]);
    const [what, why, , , , approval] = explainCase(item, 'mock').map((entry) => entry.answer);
    expect(what).toContain('Hold dispatch');
    expect(what).not.toContain('FIRE-01');
    expect(why).toBe(
      'Policy stopped the dispatch because the report data looks unusual or contradictory. op-1 then changed the decision: “Caller confirmed.”',
    );
    expect(approval).toContain('op-1');
  });

  it('gives the same recommendation after the case has closed', () => {
    const closed = { ...incident, lifecycle: 'resolved' } as IncidentRecord;
    const [hold, whyHold] = answers({ state: 'HOLD_FOR_HUMAN', matched_rules: ['R-DATA-QUALITY-HOLD-01'], unit_review: null }, [], closed);
    // The types on a held record are the advice of Laya. Policy recommended no unit.
    expect(hold).toBe('Hold dispatch until a person checks the case. Laya suggested fire truck.');
    expect(whyHold).toContain('Policy stopped the dispatch');

    const [what, why, basis] = answers(
      { state: 'REJECTED_INPUT', priority: 'LOW', matched_rules: ['R-INPUT-REJECT-01'], ...notRun, unit_review: null },
      [],
      closed,
    );
    expect(what).toContain('Do not act on this report');
    expect(why).toContain('failed the input checks');
    expect(basis).toContain('did not run');
  });

  it('does not say that the models did not run when they did', () => {
    // A good report after a rejected one reaches the models, but the case stays rejected.
    const [, , basis] = answers({ state: 'REJECTED_INPUT', priority: 'LOW', matched_rules: ['R-INPUT-REJECT-01'], unit_review: null }, []);
    expect(basis).not.toContain('did not run');
    expect(basis).toContain('did not use');
  });

  it('does not claim an approved response in the rule text, which Low priority also uses', () => {
    expect(ruleText('R-AUTO-APPROVE-01')).toBe('No rule asked for a hold. Above Low priority, this allows a response.');
  });

  it('says that one of several types was enough when none was free', () => {
    const [what, why] = answers({ state: 'CONTENTION_ESCALATION', recommended_resources: ['fire_truck', 'ambulance'], unit_review: null }, []);
    expect(what).toBe('Send fire truck or ambulance. None was free.');
    expect(why).toBe('No rule asked for a hold, but no suitable unit was free.');
  });

  it('does not explain an approval with a rule that only lowered the priority', () => {
    const [, why] = answers({
      matched_rules: ['R-INV-5-CRITICAL-NEEDS-TWO-SIGNALS-01', 'R-AUTO-APPROVE-01'],
      reasons: ['Policy invariant 5 requires two independent supporting model signals for CRITICAL.'],
    });
    expect(why).toBe('No rule asked for a hold, so policy approved a response at High priority.');
  });

  it('says when policy decided without Laya, and when it sends nobody', () => {
    const degraded = answers({ state: 'MODEL_DEGRADED', matched_rules: ['R-LAYA-FALLBACK-POLICY-ONLY-01', 'R-LAYA-MODEL-DEGRADED-01'] });
    expect(degraded[1]).toContain('Laya gave no usable advice');
    const low = answers({ priority: 'LOW', recommended_resources: [], assigned_resource_ids: [], unit_review: null }, []);
    expect(low[0]).toBe('Record the incident and send no unit.');
    expect(low[1]).toBe('Policy sends no unit at Low priority.');
  });

  it('explains a hold with the rules that caused it, not with the first recorded reason', () => {
    // Rules and reasons of a real held case. The first two did not cause the hold.
    const [, why] = answers(
      {
        state: 'HOLD_FOR_HUMAN',
        matched_rules: [
          'R-INV-5-CRITICAL-NEEDS-TWO-SIGNALS-01',
          'R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01',
          'R-LAYA-HUMAN-REVIEW-SUGGESTED-01',
          'R-DATA-QUALITY-HOLD-01',
          'R-LOW-CONFIDENCE-HOLD-01',
        ],
        reasons: ['Policy invariant 5 requires two independent supporting model signals for CRITICAL.'],
      },
      [],
    );
    expect(why).toBe(
      'Policy stopped the dispatch because the report data looks unusual or contradictory, overall confidence is below 0.60 and Laya asked for a person.',
    );
  });

  it('keeps the policy reason after a priority change and adds the reason of the person', () => {
    const records = [
      base,
      { ...base, state: 'OVERRIDE_ACTIVE', override: { override_type: 'CHANGE_PRIORITY', operator_id: 'op-1', reason: 'School nearby.' } },
    ] as unknown as DecisionRecord[];
    const [item] = buildCases([incident], records, [held]);
    const why = explainCase(item, 'mock')[1].answer;
    expect(why).toContain('policy approved a response');
    expect(why).toContain('op-1 then changed the priority: “School nearby.”');
  });

  it('does not offer a second dispatch while a unit is still reserved', () => {
    const result = answers({ state: 'HOLD_FOR_HUMAN', unit_review: null });
    expect(result[3]).not.toContain('Approve');
    expect(result[3]).toContain('reject the report');
  });

  it('does not say the models failed when a rejected report never reached them', () => {
    const [, why, basis] = answers({ state: 'REJECTED_INPUT', matched_rules: ['R-INPUT-REJECT-01'], ...notRun, unit_review: null }, []);
    expect(why).toContain('failed the input checks');
    expect(basis).toContain('did not run');
  });

  it('does not claim to know which mode Laya used at the time', () => {
    expect(answers()[4]).toContain('The record does not say which mode gave this answer.');
  });

  it('does not claim that priority went down when it was already Low', () => {
    expect(ruleText('R-TRUST-DOWNWEIGHT-01')).toContain('unless it was already Low');
  });

  it('admits when a rule has no plain description', () => {
    expect(ruleText('R-INPUT-REJECT-01')).toContain('failed validation');
    expect(ruleText('R-NEW-99')).toContain('No plain description yet');
  });
});
