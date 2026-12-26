import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AccessContext, type AccessState } from '../hooks/useAccess';
import type { StatePayload } from '../types/api';
import { Header } from './Header';

const render = (state: Partial<StatePayload>, permissions = ['simulate']) =>
  renderToStaticMarkup(
    createElement(AccessContext.Provider, { value: { access: { login_required: true, permissions } } as unknown as AccessState }, createElement(Header, {
      state: { simulated_time: '2026-12-25T10:00:00Z', running: false, laya_mode: 'mock', ...state } as StatePayload,
      isConnected: true,
      isRefreshing: false,
      activeTab: 'dashboard',
      onRefresh: () => {},
      onTogglePlayPause: () => {},
      onMenuClick: () => {},
    })),
  );

describe('the clock button in the header', () => {
  const execution = (enabled: boolean) => ({ enabled, speed: 4 }) as StatePayload['execution'];

  it('says how to start a clock that stands still', () => {
    expect(render({ feed_mode: 'mock', execution: execution(false) })).toContain('PAUSED · START');
  });

  it('does not say RUNNING while travel is off, because the clock then stands still', () => {
    const html = render({ feed_mode: 'mock', running: true, execution: execution(false) });
    expect(html).toContain('PAUSED · START');
    expect(html).not.toContain('RUNNING');
  });

  it('does not offer the start to a role that may not run the simulation', () => {
    const html = render({ feed_mode: 'mock', execution: execution(false) }, []);
    expect(html).toContain('PAUSED');
    expect(html).not.toContain('START');
  });

  it('says RUNNING when the clock moves', () => {
    const html = render({ feed_mode: 'mock', running: true, execution: execution(true) });
    expect(html).toContain('RUNNING');
    expect(html).not.toContain('PAUSED');
  });
});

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
