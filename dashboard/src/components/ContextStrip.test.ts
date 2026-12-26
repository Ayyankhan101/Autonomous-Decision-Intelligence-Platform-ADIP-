import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { ContextStrip } from './ContextStrip';

test('cached GDELT news stays visibly stale alongside other sources', () => {
  const retrieved = '2026-01-01T12:00:00Z';
  const html = renderToStaticMarkup(createElement(ContextStrip, { feeds: {
    mode: 'live', running: true, feeds: [],
    advisories: [
      { source: 'eonet', title: 'Regional event' },
      { source: 'gdelt', title: 'Unverified news lead', stale: true, retrieved_at: retrieved },
    ],
  } }));
  expect(html).toContain('Regional event');
  expect(html).toContain('GDELT');
  expect(html).toContain('Stale · cached');
  expect(html).toContain(retrieved);
  expect(html).toContain('Unverified news lead');
});

test('a GDACS flood alert is not hidden behind a GDACS quake alert', () => {
  const html = renderToStaticMarkup(createElement(ContextStrip, { feeds: {
    mode: 'live', running: true, feeds: [],
    advisories: [
      { source: 'gdacs', title: 'Orange earthquake alert' },
      { source: 'gdacs', title: 'Red flood alert' },
    ],
  } }));
  expect(html).toContain('Orange earthquake alert');
  expect(html).toContain('Red flood alert');
});

test('expired or invalid timestamps cannot present cached news as current', () => {
  for (const stale_at of ['2000-01-01T00:00:00Z', 'invalid', undefined]) {
    const html = renderToStaticMarkup(createElement(ContextStrip, { feeds: {
      mode: 'live', running: false, feeds: [],
      advisories: [{ source: 'gdelt', title: 'News', stale: false, stale_at, retrieved_at: 'bad' }],
    } }));
    expect(html).toContain('Stale · cached');
    expect(html).not.toContain('Invalid Date');
  }
});

test('only absolute HTTP(S) advisory URLs become links', () => {
  for (const url of ['javascript:alert(1)', 'bad url', 'https://', '//example.org', 'http://example.org/', 'https://example.org/']) {
    const html = renderToStaticMarkup(createElement(ContextStrip, { feeds: {
      mode: 'live', running: true, feeds: [],
      advisories: [{ source: 'reliefweb', title: 'Advisory text', url }],
    } }));
    expect(html).toContain('Advisory text');
    expect(html.includes('href=')).toBe(url.endsWith('example.org/'));
  }
});

test('failed GDELT is unavailable even without a cached item', () => {
  const html = renderToStaticMarkup(createElement(ContextStrip, { feeds: {
    mode: 'live', running: true, advisories: [],
    feeds: [{ name: 'gdelt', ok: false, consecutive_failures: 1, events_last_poll: 0, total_events: 0 }],
  } }));
  expect(html).toContain('GDELT · unavailable');
  expect(html).not.toContain('Awaiting live feed data');
});

test('a quiet GDELT poll and unconfigured ReliefWeb are distinguishable', () => {
  const html = renderToStaticMarkup(createElement(ContextStrip, { feeds: {
    mode: 'live', running: true, advisories: [],
    feeds: [
      { name: 'gdelt', ok: true, consecutive_failures: 0, events_last_poll: 0, total_events: 0 },
      { name: 'reliefweb', ok: false, detail: 'not_configured', consecutive_failures: 0, events_last_poll: 0, total_events: 0 },
    ],
  } }));
  expect(html).toContain('GDELT · no regional matches');
  expect(html).toContain('ReliefWeb · not configured');
});

const text = (html: string) => html.replace(/<[^>]*>/g, '');

test('the GDACS chip counts the alerts of the last check, not a sum over every poll', () => {
  // The same two alerts were found on each of eight polls.
  const html = renderToStaticMarkup(createElement(ContextStrip, { feeds: {
    mode: 'live', running: true, advisories: [],
    feeds: [{ name: 'gdacs', ok: true, consecutive_failures: 0, events_last_poll: 2, total_events: 16 }],
  } }));
  expect(text(html)).toContain('2 alerts in the last check');
  expect(text(html)).not.toContain('16');
  const one = renderToStaticMarkup(createElement(ContextStrip, { feeds: {
    mode: 'live', running: true, advisories: [],
    feeds: [{ name: 'gdacs', ok: true, consecutive_failures: 0, events_last_poll: 1, total_events: 9 }],
  } }));
  expect(text(one)).toContain('1 alert in the last check');
});

test('weather data is credited to Open-Meteo, with the licence and a link', () => {
  const html = renderToStaticMarkup(createElement(ContextStrip, { feeds: {
    mode: 'live', running: true, feeds: [], advisories: [],
    weather: { temperature_c: 31, flood_risk: false },
  } }));
  expect(text(html)).toContain('Weather data by Open-Meteo.com (CC BY 4.0)');
  expect(html).toContain('href="https://open-meteo.com/"');
  expect(html).toContain('href="https://creativecommons.org/licenses/by/4.0/"');
});

test('news leads are credited to the GDELT Project, with a link, only where they are shown', () => {
  const shown = renderToStaticMarkup(createElement(ContextStrip, { feeds: {
    mode: 'live', running: true, feeds: [],
    advisories: [{ source: 'gdelt', title: 'Unverified news lead' }],
  } }));
  expect(text(shown)).toContain('News data: the GDELT Project');
  expect(shown).toContain('href="https://www.gdeltproject.org/"');
  const none = renderToStaticMarkup(createElement(ContextStrip, { feeds: {
    mode: 'live', running: true, feeds: [], advisories: [{ source: 'gdacs', title: 'Red flood alert' }],
  } }));
  expect(text(none)).not.toContain('GDELT Project');
  expect(text(none)).not.toContain('Open-Meteo');
});

test('credit links open in a new tab without sending the page address', () => {
  const html = renderToStaticMarkup(createElement(ContextStrip, { feeds: {
    mode: 'live', running: true, feeds: [], advisories: [{ source: 'gdelt', title: 'Lead' }], weather: { flood_risk: false },
  } }));
  const credit = html.slice(html.indexOf('data-testid="feed-credits"'));
  expect(credit.match(/rel="noopener noreferrer"/g)?.length).toBe(3);
});

test('the time that a feed item was retrieved is written in UTC', () => {
  const html = renderToStaticMarkup(createElement(ContextStrip, { feeds: {
    mode: 'live', running: true, feeds: [],
    advisories: [{ source: 'eonet', title: 'Regional event', retrieved_at: '2026-12-25T21:09:01Z' }],
  } }));
  expect(text(html)).toContain('Retrieved 2026-12-25 21:09:01 UTC');
});
