import { describe, expect, it } from 'vitest';
import type { Case, CaseStatus } from './cases';
import type { AuditEntry, StatePayload } from '../types/api';
import { whatNow } from './now';

const unit = { resource_id: 'fire-01', type: 'fire_truck' };
const now = (status: CaseStatus, more: object = {}, live = false, running = true) =>
  whatNow({ status, units: [], movement: [], decision: null, ...more } as unknown as Case, { feed_mode: live ? 'live' : 'mock', running });

describe('what happens now', () => {
  it('uses the agreed hold sentence and says nothing was sent', () => {
    expect(now('held').text).toBe(
      'Automatic dispatch is on hold because this report requires verification. No unit has been sent.',
    );
  });

  it('does not say "nothing was sent" when a unit is still reserved', () => {
    expect(now('held', { units: [unit] }).text).toContain('Fire Truck FIRE-01 is still reserved');
  });

  it('gives the real cause of a hold that is not about the report', () => {
    const held = (more: object) => now('held', { ruling: { matched_rules: [], ...more } }).text;
    expect(held({ matched_rules: ['R-MODEL-FAILURE-HOLD-01'] })).toContain('because a model signal is missing');
    expect(held({ matched_rules: ['R-LAYA-LOW-ANSWER-CONFIDENCE-01'] })).toContain('because Laya scored its own answer too low.');
    expect(held({ matched_rules: ['R-LAYA-HUMAN-REVIEW-SUGGESTED-01'] })).toContain('because Laya asked for a person.');
    expect(held({ matched_rules: ['R-LAYA-HUMAN-REVIEW-SUGGESTED-01', 'R-LOW-CONFIDENCE-HOLD-01'] })).toContain(
      'because overall confidence is below 0.60 and Laya asked for a person.',
    );
    expect(held({ matched_rules: ['R-DATA-QUALITY-HOLD-01', 'R-LAYA-LOW-ANSWER-CONFIDENCE-01'] })).toContain('requires verification');
    const person = (override_type: string) => held({ matched_rules: ['R-AUTO-APPROVE-01'], override: { override_type } });
    expect(person('ESCALATE_TO_HUMAN')).toContain('A person asked for another check, and a person must still decide.');
    expect(person('MARK_DATA_UNTRUSTED')).toContain('A person marked the report data as untrusted');
  });

  it('says that one of several suitable units would be enough, and what is still reserved', () => {
    const shortage = (unavailable_types: string[], more: object = {}) =>
      now('shortage', { decision: { state: 'CONTENTION_ESCALATION', unit_review: { unavailable_types } }, ...more }).text;
    expect(shortage(['ambulance'])).toContain('No ambulance was free.');
    expect(shortage(['fire_truck', 'ambulance'])).toContain('No fire truck or ambulance was free. One of them is enough.');
    expect(shortage(['ambulance'], { units: [unit] })).toContain('FIRE-01 is still reserved, but not moving');
  });

  it('does not say "nothing was sent" for a rejected report when a unit is still reserved', () => {
    expect(now('rejected').text).toContain('nothing was sent');
    const text = now('rejected', { units: [unit] }).text;
    expect(text).toContain('Fire Truck FIRE-01 is still reserved, but not moving.');
    expect(text).not.toContain('nothing was sent');
  });

  it('does not say travel is off while it is on', () => {
    const on = { feed_mode: 'mock', running: true, execution: { enabled: true, events: [] } } as unknown as StatePayload;
    const item = { status: 'assigned', units: [unit], movement: [], decision: null } as unknown as Case;
    // The backend plans no trip for some signed decisions, so nothing may be promised here.
    expect(whatNow(item, on).text).toBe('No simulated trip has started. If none starts, close the case when the response is done.');
  });

  it('does not promise movement while the clock is paused', () => {
    const moving = { units: [unit], movement: [{ resource_id: 'fire-01', category: 'fire_truck', phase: 'en_route' }] };
    for (const status of ['assigned', 'travelling', 'on_scene'] as const) {
      expect(now(status, moving, false, false).text).toContain('The clock is paused');
      expect(now(status, moving).text).not.toContain('paused');
    }
    // Nothing is simulated here, so the clock is not the reason.
    expect(now('assigned', { units: [unit] }, false, false).text).not.toContain('paused');
  });

  it('explains why no movement is shown', () => {
    // It names no button: the Presenter has no header, and some roles may not start the simulation.
    expect(now('assigned', { units: [unit] }).text).toBe('Simulated travel is off, so nothing moves until someone starts the simulation.');
    expect(now('assigned', { units: [unit] }, true).text).toContain('No vehicle tracking is connected');
    const blocked = { resource_id: 'fire-01', category: 'fire_truck', phase: 'route_unavailable' };
    const stuck = now('stuck', { units: [unit], movement: [blocked] });
    expect(stuck.title).toBe('Fire Truck FIRE-01 is assigned but cannot move');
    expect(stuck.text).toContain('will not close by itself');
    const halted = { resource_id: 'fire-02', category: 'fire_truck', phase: 'cancelled' };
    expect(now('stuck', { movement: [blocked, halted] }).text).toContain(
      'The simulation found no road route for Fire Truck FIRE-01. The simulated trip of Fire Truck FIRE-02 was stopped.',
    );
  });

  describe('a closed case', () => {
    const incident = { incident_id: 'inc-1' };
    const closed = (more: object, events: object[] = [], closing?: AuditEntry) =>
      whatNow(
        { status: 'closed', units: [], movement: [], decision: null, history: [{ decision_id: 'd1' }], incident, ...more } as unknown as Case,
        { feed_mode: 'mock', running: true, execution: { events } } as unknown as StatePayload,
        closing,
      ).text;
    const approved = { override: { override_type: 'ASSIGN_RESOURCES', operator_id: 'op-1', reason: 'Caller confirmed.' } };

    it('does not name the simulation as a person who closed it', () => {
      const text = closed({ decision: approved }, [], { actor: 'system', reason: 'Work at the scene finished.' } as AuditEntry);
      expect(text).toBe('The simulated response ended, so the case closed by itself.');
    });

    it('gives the reason of the person who closed it', () => {
      expect(closed({ decision: approved }, [], { actor: 'op-2', reason: 'Units are back.' } as AuditEntry)).toBe('op-2: Units are back.');
      const dismissed = { override: { override_type: 'DISMISS_INCIDENT', operator_id: 'op-1', reason: 'Duplicate call.' } };
      expect(closed({ decision: dismissed })).toBe('op-1: Duplicate call.');
    });

    it('does not present an approval as the reason for closing', () => {
      const text = closed({ decision: approved }, [{ incident_id: 'inc-1', decision_id: 'd1', phase: 'resolved' }]);
      expect(text).not.toContain('Caller confirmed.');
      expect(text).toContain('The simulated response ended');
    });

    it('does not take the end of an older case with the same id', () => {
      expect(closed({}, [{ incident_id: 'inc-1', decision_id: 'd-old', phase: 'resolved' }])).not.toContain('closed by itself');
    });

    it('says when a unit is still on its way back', () => {
      const returning = [{ resource_id: 'fire-01', category: 'fire_truck', phase: 'returning' }];
      expect(closed({ movement: returning })).toContain('Fire Truck FIRE-01 is returning and is not free yet.');
    });
  });

  it('does not say a unit is on the way when it has already arrived', () => {
    const second = { resource_id: 'fire-02', type: 'fire_truck' };
    const movement = [
      { resource_id: 'fire-01', category: 'fire_truck', phase: 'responding' },
      { resource_id: 'fire-02', category: 'fire_truck', phase: 'travelling' },
    ];
    const { title, text } = now('travelling', { units: [unit, second], movement });
    expect(title).toBe('Fire Truck FIRE-02 is on the way');
    expect(text).toContain('Already on scene: Fire Truck FIRE-01.');
  });
});
