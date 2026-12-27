import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { FeedsResponse, StatePayload } from '../types/api';
import { SettingsPage } from './SettingsPage';

const render = (state: Partial<StatePayload> = {}, more: { feeds?: FeedsResponse; isConnected?: boolean } = {}) => renderToStaticMarkup(
  createElement(SettingsPage, {
    state: { simulated_time: '2026-12-25T10:00:00Z', running: false, laya_mode: 'live', last_laya_status: null, vision_mode: 'mock', feed_mode: 'mock', ...state } as StatePayload,
    feeds: null,
    visionStatus: null,
    isConnected: true,
    isRefreshing: false,
    refresh: () => {},
    onReset: () => {},
    ...more,
  }),
);
const html = render();

describe('the Settings page', () => {
  it('says that the 2D map loads its tiles from OpenStreetMap, also with mock feeds', () => {
    expect(html).toContain('tile.openstreetmap.org');
    expect(html).toMatch(/OpenStreetMap[^<]*sees your address/);
  });

  it('does not say that a live model is active before it has answered', () => {
    expect(html).toContain('no answer yet');
    expect(html).not.toContain('Active');
  });

  it('calls a live model active only while the backend answers', () => {
    expect(render({ last_laya_status: 'ok' })).toContain('>Active<');
    expect(render({ last_laya_status: 'ok' }, { isConnected: false })).not.toContain('>Active<');
  });

  it('does not call the saved answers of Laya an active model', () => {
    const cached = render({ laya_mode: 'cache', last_laya_status: 'ok' });
    expect(cached).toContain('Saved test answers');
    expect(cached).not.toContain('>Active<');
  });

  it('says how many feeds answered, or that there is no data yet', () => {
    const feeds = { mode: 'live', weather: null, advisories: [], feeds: [{ name: 'gdacs', ok: true }, { name: 'gdelt', ok: false }, { name: 'reliefweb', ok: false, detail: 'not_configured' }] } as unknown as FeedsResponse;
    expect(html).toContain('No data yet.');
    expect(render({ feed_mode: 'live' }, { feeds })).toContain('1 of 2 feeds answered last time.');
  });
});
