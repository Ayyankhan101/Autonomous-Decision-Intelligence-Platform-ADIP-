import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AccessContext, type AccessState } from '../hooks/useAccess';
import type { StatePayload } from '../types/api';
import { Header } from './Header';

const render = (state: Partial<StatePayload>, permissions = ['simulate'], more: { state?: null; visionStatus?: string | null; isConnected?: boolean } = {}) =>
  renderToStaticMarkup(
    createElement(AccessContext.Provider, { value: { access: { login_required: true, permissions } } as unknown as AccessState }, createElement(Header, {
      state: { simulated_time: '2026-12-25T10:00:00Z', running: false, laya_mode: 'mock', ...state } as StatePayload,
      visionStatus: null,
      isConnected: true,
      isRefreshing: false,
      activeTab: 'dashboard',
      onRefresh: () => {},
      onTogglePlayPause: () => {},
      onMenuClick: () => {},
      ...more,
    })),
  );

describe('the clock button in the header', () => {
  const execution = (enabled: boolean) => ({ enabled, speed: 4 }) as StatePayload['execution'];

  it('says how to start a clock that stands still', () => {
    expect(render({ feed_mode: 'mock', execution: execution(false) })).toContain('Simulation Paused · Start');
  });

  it('does not say that it is active while travel is off, because the clock then stands still', () => {
    const html = render({ feed_mode: 'mock', running: true, execution: execution(false) });
    expect(html).toContain('Simulation Paused · Start');
    expect(html).not.toContain('Simulation Active');
  });

  it('does not offer the start to a role that may not run the simulation', () => {
    const html = render({ feed_mode: 'mock', execution: execution(false) }, []);
    expect(html).toContain('Simulation Paused');
    expect(html).not.toContain('· Start');
  });

  it('says that it is active when the clock moves', () => {
    const html = render({ feed_mode: 'mock', running: true, execution: execution(true) });
    expect(html).toContain('Simulation Active');
    expect(html).not.toContain('Simulation Paused');
  });
});

describe('the status words in the header', () => {
  it('says whether the backend answers', () => {
    expect(render({})).toContain('Backend Connected');
    const offline = render({ laya_mode: 'live', last_laya_status: 'ok' }, ['simulate'], { isConnected: false });
    expect(offline).toContain('Backend Offline');
    expect(offline).not.toContain('Backend Connected');
    expect(offline).toContain('Not confirmed, backend offline');
    expect(offline).not.toContain('Available');
  });

  it('does not say that the backend is connected before its first answer', () => {
    const html = render({}, ['simulate'], { state: null });
    expect(html).toContain('Connecting…');
    expect(html).not.toContain('Backend Connected');
  });

  it('does not say that the simulation is active while the backend is offline', () => {
    const html = render({ feed_mode: 'mock', running: true, execution: { enabled: true, speed: 4 } as StatePayload['execution'] }, ['simulate'], { isConnected: false });
    expect(html).toContain('Simulation Not Confirmed');
    expect(html).not.toContain('Simulation Active');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="The last request to the backend failed/);
  });

  it('names a simulated environment, and never calls live feeds simulated', () => {
    expect(render({ feed_mode: 'mock' })).toContain('>Simulation Environment<');
    const live = render({ feed_mode: 'live' });
    expect(live).toContain('>Live Feeds<');
    expect(live).not.toContain('Simulation Environment');
  });
});

describe('the AI capabilities in the header', () => {
  it('never calls Laya the decision engine', () => {
    const html = render({ last_laya_status: 'ok' });
    expect(html).toContain('AI recommendations');
    expect(html).not.toMatch(/Decision engine/i);
  });

  it('does not show demonstration answers as a working model, and does not turn green', () => {
    const html = render({ laya_mode: 'mock', last_laya_status: 'ok' });
    expect(html).toContain('Demonstration only');
    expect(html).not.toContain('Available');
    expect(html).not.toContain('is-ok');
  });

  it('has the switch between simulated answers and the real model, and says which one is on', () => {
    const pressed = (html: string) => /aria-pressed="true"[^>]*>([^<]+)</.exec(html)?.[1];
    const simulated = render({ laya_mode: 'mock', laya_live_on: 'aws' });
    expect(pressed(simulated)).toBe('Simulated answers');
    expect(simulated).toContain('no model runs');
    const real = render({ laya_mode: 'live', laya_live_on: 'aws' });
    expect(pressed(real)).toBe('Real Laya model');
    expect(real).toContain('real Laya model on AWS');
    // Without the permission it only shows the state.
    expect(render({ laya_mode: 'live' }, [])).toMatch(/aria-pressed="false" disabled=""/);
  });

  it('says that the selected mode has not answered yet, and does not claim a status', () => {
    const html = render({ laya_mode: 'live', last_laya_status: null });
    expect(html).toContain('Not confirmed yet');
    expect(html).not.toContain('Available');
  });

  it('says so when the selected mode gave an answer that cannot be used', () => {
    expect(render({ laya_mode: 'live', last_laya_status: 'invalid_response' })).toContain('Not responding correctly');
  });

  it('is green only when every capability is confirmed', () => {
    const live = { laya_mode: 'live', last_laya_status: 'ok', vision_mode: 'live' };
    expect(render(live)).not.toContain('is-ok');
    expect(render(live, ['simulate'], { visionStatus: 'ok' })).toContain('is-ok');
  });
});
