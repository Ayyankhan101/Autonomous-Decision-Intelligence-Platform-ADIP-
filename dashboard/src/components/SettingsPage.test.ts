import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { StatePayload } from '../types/api';
import { SettingsPage } from './SettingsPage';

const html = renderToStaticMarkup(
  createElement(SettingsPage, {
    state: { simulated_time: '2026-12-25T10:00:00Z', running: false, laya_mode: 'live', last_laya_status: null, vision_mode: 'mock', feed_mode: 'mock' } as StatePayload,
    feeds: null,
    visionStatus: null,
    isConnected: true,
    isRefreshing: false,
    refresh: () => {},
    onReset: () => {},
  }),
);

describe('the Settings page', () => {
  it('says that the 2D map loads its tiles from OpenStreetMap, also with mock feeds', () => {
    expect(html).toContain('tile.openstreetmap.org');
    expect(html).toMatch(/OpenStreetMap[^<]*sees your address/);
  });

  it('does not say that a live model is active before it has answered', () => {
    expect(html).toContain('no answer yet');
    expect(html).not.toContain('Active');
  });
});
