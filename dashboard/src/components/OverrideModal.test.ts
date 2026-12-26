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
  matched_rules: ['R-LAYA-REVIEW'],
} as unknown as DecisionRecord;

const render = (given: DecisionRecord | null) =>
  renderToStaticMarkup(createElement(OverrideModal, { decision: given, onClose: () => {}, onSuccess: () => {} }));

describe('the override window', () => {
  const html = render(decision);

  it('is a native modal dialog that is named by its heading, so the page behind it is inert', () => {
    expect(html).toMatch(/^<dialog /);
    const id = /aria-labelledby="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toMatch(new RegExp(`<h2[^>]*id="${id}"[^>]*>Apply Human Override</h2>`));
  });

  it('keeps the dialog in the page while closed, so that the focus can go back to the button that opened it', () => {
    const closed = render(null);
    expect(closed).toMatch(/^<dialog /);
    expect(closed).not.toContain('Authorize');
  });

  it('keeps every field and rule of the form', () => {
    for (const text of ['Operator Identifier', 'Override Action', 'Override Basis', 'Structured Justification', 'Authorize &amp; Sign Override', 'Close override dialog', 'Cancel']) {
      expect(html).toContain(text);
    }
    expect(html).toMatch(/<textarea[^>]*required=""[^>]*maxLength="1000"|<textarea[^>]*maxLength="1000"[^>]*required=""/);
    expect(html).toContain('Cite clause: R-LAYA-REVIEW');
  });

  it('calls the audit log append-only and says that a later change would be detected, never immutable', () => {
    expect(html).not.toMatch(/immutable|permanently|tamper-proof/i);
    expect(html.match(/append-only audit log/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('later change');
    expect(html).toContain('would be detected');
  });

  it('keeps the bold of the badge that it had in the heading', () => {
    expect(html).toMatch(/font-bold font-mono[^"]*">Zero-trust friction/);
  });

  it('keeps the badge clear of the close button', () => {
    expect(html).toMatch(/<div class="[^"]*\bpr-10\b[^"]*"[^>]*><div[^>]*><svg/);
  });
});
