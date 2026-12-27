import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AccessContext, type AccessState } from '../../hooks/useAccess';
import type { StatePayload } from '../../types/api';
import { HealthPanel } from './HealthPanel';

const render = (state: Partial<StatePayload> | null, more: { visionStatus?: string | null; isConnected?: boolean; permissions?: string[] } = {}) => {
  const { permissions = ['verify'], ...props } = more;
  return renderToStaticMarkup(
    createElement(
      AccessContext.Provider,
      { value: { access: { login_required: true, permissions } } as unknown as AccessState },
      createElement(HealthPanel, {
        state: state && ({ laya_mode: 'mock', vision_mode: 'mock', incident_count: 1, decision_count: 2, ...state } as StatePayload),
        visionStatus: null,
        isConnected: true,
        ...props,
      }),
    ),
  );
};

/** The part of the page about one service. */
const row = (html: string, name: string) => html.split('<li>').find((part) => part.includes(`<b>${name}</b>`)) ?? '';

describe('System Diagnostics', () => {
  it('does not call a live image model available before it has answered', () => {
    expect(row(render({ vision_mode: 'live' }), 'Image analysis')).toContain('Not confirmed yet');
    expect(row(render({ vision_mode: 'live' }, { visionStatus: 'ok' }), 'Image analysis')).toContain('Available');
  });

  it('does not show the audit log as checked, and says why a role may not check it', () => {
    const html = render({}, { permissions: [] });
    expect(row(html, 'Audit log')).toContain('Not checked');
    expect(html).not.toContain('Intact');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-describedby="verify-why"/);
    expect(html).toMatch(/id="verify-why"[^>]*>[^<]+</);
    expect(render({})).not.toContain('verify-why');
  });

  it('reports a record that could not be written', () => {
    expect(row(render({ audit_write_failed: true }), 'Audit log')).toContain('Write failed');
  });

  it('confirms nothing while the backend is offline or has not answered', () => {
    const offline = render({ laya_mode: 'live', last_laya_status: 'ok' }, { isConnected: false });
    expect(row(offline, 'Decision backend')).toContain('Offline');
    expect(row(offline, 'AI recommendations (Laya)')).toContain('Not confirmed, backend offline');
    expect(row(offline, 'AI recommendations (Laya)')).toContain('before the connection was lost');
    expect(row(render(null), 'Decision backend')).not.toContain('Connected');
  });
});
