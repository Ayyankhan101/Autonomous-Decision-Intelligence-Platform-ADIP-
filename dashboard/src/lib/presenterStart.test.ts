import { describe, expect, it } from 'vitest';
import { planStart, type StartInput } from './presenterStart';

const base: StartInput = {
  scenario: 0,
  supported: true,
  execute: true,
  fresh: true,
  hasOpenWork: false,
  executionEnabled: false,
  hasIncidents: false,
};

describe('planStart', () => {
  it.each([0, 1, 2])('story scenario %i starts from a clean session in simulation mode', (scenario) => {
    const plan = planStart({ ...base, scenario });
    expect(plan.reset).toBe(true);
    expect(plan.enableExecution).toBe(true);
    expect(plan.note).toMatch(/new simulation/i);
  });

  it('asks for confirmation only when a reset would clear something', () => {
    expect(planStart({ ...base, hasOpenWork: false }).needsConfirm).toBe(false);
    expect(planStart({ ...base, hasOpenWork: true }).needsConfirm).toBe(true);
  });

  it('keeps the current session when "fresh" is unticked and warns that earlier reports still count', () => {
    const plan = planStart({ ...base, scenario: 2, fresh: false, hasOpenWork: true });
    expect(plan.reset).toBe(false);
    expect(plan.needsConfirm).toBe(false);
    expect(plan.note).toMatch(/earlier reports/i);
  });

  it('turns vehicle movement on in a kept session only if it is not already on', () => {
    expect(planStart({ ...base, fresh: false }).enableExecution).toBe(true);
    expect(planStart({ ...base, fresh: false, executionEnabled: true }).enableExecution).toBe(false);
  });

  it('never resets or moves vehicles when the operator opted out of running assignments', () => {
    const plan = planStart({ ...base, execute: false });
    expect(plan.reset).toBe(false);
    expect(plan.enableExecution).toBe(false);
  });

  it('keeps the what-if comparison on the existing session and needs an incident first', () => {
    const none = planStart({ ...base, scenario: 3, hasIncidents: false });
    expect(none).toMatchObject({ reset: false, enableExecution: false, needsConfirm: false });
    expect(none.note).toMatch(/report an incident first/i);
    expect(planStart({ ...base, scenario: 3, hasIncidents: true }).note).not.toMatch(/report an incident first/i);
  });

  it('says plainly that no vehicle will move when the session cannot simulate journeys', () => {
    const plan = planStart({ ...base, supported: false, hasOpenWork: true });
    expect(plan.reset).toBe(false);
    expect(plan.enableExecution).toBe(false);
    expect(plan.needsConfirm).toBe(false);
    expect(plan.note).toMatch(/no vehicle will move/i);
  });
});
