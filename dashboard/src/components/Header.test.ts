import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { StatePayload } from '../types/api';
import { Header } from './Header';

const render = (state: Partial<StatePayload>) =>
  renderToStaticMarkup(
    createElement(Header, {
      state: { simulated_time: '2026-12-25T10:00:00Z', running: false, laya_mode: 'mock', ...state } as StatePayload,
      isConnected: true,
      isRefreshing: false,
      activeTab: 'dashboard',
      onRefresh: () => {},
      onTogglePlayPause: () => {},
      onMenuClick: () => {},
    }),
  );

describe('the AI services in the header', () => {
  it('calls Laya an adviser, never the decision engine', () => {
    const html = render({ last_laya_status: 'ok' });
    expect(html).toContain('AI adviser · Laya');
    expect(html).not.toMatch(/Decision engine/i);
  });

  it('says that the selected mode has not answered yet, and does not claim a status', () => {
    const html = render({ laya_mode: 'live', last_laya_status: null });
    expect(html).toContain('live · no answer yet');
    expect(html).not.toContain('live · ok');
    expect(html).not.toContain('status unavailable');
  });

  it('names the status of the selected mode when it has answered', () => {
    expect(render({ laya_mode: 'live', last_laya_status: 'invalid_response' })).toContain('live · invalid response');
  });
});
