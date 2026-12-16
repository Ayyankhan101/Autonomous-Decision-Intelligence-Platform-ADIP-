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
