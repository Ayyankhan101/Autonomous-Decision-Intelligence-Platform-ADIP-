import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { FeedsResponse, StatePayload } from '../types/api';
import { CityDashboard } from './CityDashboard';
import { RealFeeds } from './RealFeeds';
import { SettingsPage } from './SettingsPage';

const last_poll = '2026-12-28T03:12:05Z';
const status = (name: string, more = {}) => ({ name, ok: true, last_poll, consecutive_failures: 0, events_last_poll: 0, total_events: 0, ...more });
const feeds: FeedsResponse = {
  mode: 'mock',
  running: true,
  feeds: ['weather', 'air_quality', 'flood_forecast', 'seismic', 'gdacs', 'eonet'].map((name) => status(name)),
  weather: { temperature_c: 4.2, precipitation_mm: 0, wind_speed_kmh: 5.6, summary: 'mainly_clear', flood_risk: false },
  air_quality: { us_aqi: 167, pm2_5: 88.9, pm10: 91.5, summary: 'unhealthy' },
  river: [{ day: '2026-12-28', discharge_m3s: 120.34 }, { day: '2026-12-29', discharge_m3s: 118 }],
  advisories: [],
};
const show = (more: Partial<FeedsResponse> = {}) => renderToStaticMarkup(createElement(RealFeeds, { feeds: { ...feeds, ...more } }));

describe('real feeds', () => {
  it('shows the readings of a quiet day, with the time of the check', () => {
    const html = show();
    for (const text of ['4.2 °C', 'Mainly clear', '5.6 km/h', '167', 'Unhealthy', '88.9 µg/m³', '120.3 m³/s', '118.0 m³/s', 'Checked at 03:12:05 UTC']) {
      expect(html).toContain(text);
    }
    expect(html.match(/None now/g)).toHaveLength(3);
  });

  it('says that it is information only, and that model values are not measurements', () => {
    const html = show();
    expect(html).toContain('never creates a case');
    expect(html).toContain('not measurements');
  });

  it('credits every source with a link', () => {
    const html = show();
    for (const host of ['open-meteo.com', 'creativecommons.org/licenses/by/4.0', 'atmosphere.copernicus.eu', 'global-flood.emergency.copernicus.eu', 'earthquake.usgs.gov', 'www.gdacs.org', 'eonet.gsfc.nasa.gov']) {
      expect(html).toContain(`href="https://${host}`);
    }
  });

  it('lists what a source reports, and links only to web addresses', () => {
    const html = show({ advisories: [
      { source: 'seismic', title: 'M 4.6 near Peshawar', url: 'https://earthquake.usgs.gov/x' },
      { source: 'gdacs', title: 'Orange flood', url: 'javascript:alert(1)' },
    ] });
    expect(html).toContain('<a href="https://earthquake.usgs.gov/x"');
    expect(html).toContain('Orange flood');
    expect(html).not.toContain('javascript:');
    expect(html.match(/None now/g)).toHaveLength(1);
  });

  it('never shows "none" or a value for a source that did not answer', () => {
    const html = show({
      feeds: feeds.feeds.map((feed) => ({ ...feed, ok: false, consecutive_failures: 2 })),
      weather: null, air_quality: null, river: [],
    });
    expect(html.match(/Not available now/g)).toHaveLength(6);
    expect(html).toContain('Last answer at 03:12:05 UTC');
    expect(html).not.toContain('None now');
  });

  it('does not call a source failed before its first check', () => {
    const html = show({ feeds: [status('seismic', { ok: false, last_poll: null })], weather: null });
    expect(html).toContain('Waiting for the first check');
    expect(html).not.toContain('Not available now');
  });

  it('works with the answer of a server that does not know air quality yet', () => {
    const html = show({ feeds: [status('weather')], air_quality: undefined, river: undefined });
    expect(html).toContain('4.2 °C');
    expect(html).not.toContain('Air quality');
  });
});

describe('the switch on the Dashboard', () => {
  const dashboard = (given: FeedsResponse | null, feed_mode = 'mock') => renderToStaticMarkup(createElement(CityDashboard, {
    cases: [], feeds: given,
    snapshot: { state: { feed_mode } as StatePayload, incidents: [], decisions: [], resources: [], auditEntries: [] },
    onShow: () => {}, onOpenCase: () => {}, onGo: () => {},
  }));

  it('starts with the simulated cases and offers the real feeds', () => {
    const html = dashboard(feeds);
    expect(html).toContain('<button type="button" aria-pressed="true">Simulated cases</button>');
    expect(html).toContain('<button type="button" aria-pressed="false">Real feeds</button>');
    expect(html).toContain('Active Incidents');
  });

  it('is not there when no real feed runs', () => {
    expect(dashboard(null)).not.toContain('Real feeds');
    expect(dashboard({ ...feeds, feeds: [] })).not.toContain('Real feeds');
  });

  it('does not call the cases simulated when the feeds are live', () => {
    expect(dashboard({ ...feeds, mode: 'live' }, 'live')).not.toContain('Simulated cases');
  });
});

it('Settings names the real feeds beside the simulation', () => {
  const html = renderToStaticMarkup(createElement(SettingsPage, {
    state: { feed_mode: 'mock' } as StatePayload, feeds, visionStatus: null, isConnected: true, isRefreshing: false, refresh: () => {}, onReset: () => {},
  }));
  expect(html).toContain('6 of 6 public sources answered last time.');
  expect(html).not.toContain('Off in the simulation environment.');
});
