import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DecisionRecord } from '../types/api';
import { OverrideModal } from './OverrideModal';

const decision = {
  decision_id: 'dec-000001',
  incident_id: 'inc-00001',
  state: 'HOLD_FOR_HUMAN',
  priority: 'HIGH',
  matched_rules: ['R-LAYA-HUMAN-REVIEW-SUGGESTED-01', 'R-NEW-RULE-01'],
} as unknown as DecisionRecord;

const render = (given: DecisionRecord | null) =>
  renderToStaticMarkup(createElement(OverrideModal, { decision: given, onClose: () => {}, onSuccess: () => {} }));

describe('the decision form', () => {
  const html = render(decision);
  const text = html.replace(/<[^>]+>/g, '\n');

  it('is a native modal dialog that is named by its heading, so the page behind it is inert', () => {
    expect(html).toMatch(/^<dialog /);
    const id = /aria-labelledby="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toMatch(new RegExp(`<h2[^>]*id="${id}"[^>]*>Sign your decision</h2>`));
  });

  it('keeps the dialog in the page while closed, so that the focus can go back to the button that opened it', () => {
    const closed = render(null);
    expect(closed).toMatch(/^<dialog /);
    expect(closed).not.toContain('Sign decision');
  });

  it('keeps every field of the form', () => {
    for (const label of ['Your operator ID', 'What do you decide?', 'New priority', 'Which rule do you overrule?', 'Your reason', 'Sign decision', 'Cancel']) {
      expect(text).toContain(label);
    }
    expect(html).toContain('aria-label="Close this form"');
    expect(html).toMatch(/<textarea[^>]*required=""[^>]*maxLength="1000"|<textarea[^>]*maxLength="1000"[^>]*required=""/);
  });

  it('names a rule by what it does, and keeps the id as its value for the record', () => {
    expect(html).toContain('<option value="R-LAYA-HUMAN-REVIEW-SUGGESTED-01">Laya asked for a person to review this case.</option>');
    expect(html).toContain('<option value="R-NEW-RULE-01">R-NEW-RULE-01</option>');
  });

  it('leaves the rule for the person to choose', () => {
    expect(html).toContain('<option value="" selected="">Choose a rule or a reason…</option>');
  });

  it('offers the actions in the words of the case buttons, not as codes', () => {
    expect(html).toContain('<option value="ASSIGN_RESOURCES">Approve and send a unit</option>');
    expect(html).toContain('<option value="ESCALATE_TO_HUMAN">Ask for more verification</option>');
    expect(text).not.toMatch(/[A-Z]{4,} [A-Z]{4,}/);
  });

  it('uses no internal terms', () => {
    expect(text).not.toMatch(/override|zero-trust|friction|baseline|governed|break-glass|enhancement/i);
  });

  it('calls the audit log append-only and says that a later change would be detected, never immutable', () => {
    expect(text).not.toMatch(/immutable|permanently|tamper-proof/i);
    expect(text).toContain('append-only audit log');
    expect(text).toContain('later change');
    expect(text).toContain('would be detected');
  });

  it('says who signed the record, and does not claim that this person set the priority', () => {
    // A person who asks for another check signs the record, but the priority is still the one policy set.
    const asked = render({ ...decision, override: { override_type: 'ESCALATE_TO_HUMAN' } } as unknown as DecisionRecord).replace(/<[^>]+>/g, '');
    expect(asked).toContain('Priority on this record: High. A person signed it last.');
    expect(asked).not.toContain('set by');
    expect(html.replace(/<[^>]+>/g, '')).toContain('Priority on this record: High. No person has signed it.');
  });

  it('keeps the heading clear of the close button', () => {
    expect(html).toMatch(/<div class="[^"]*\bpr-10\b[^"]*"[^>]*><div[^>]*><svg/);
  });
});
