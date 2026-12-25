import { describe, expect, it } from 'vitest';
import { paramUrl, readTab, tabUrl } from './views';

describe('page address', () => {
  it('opens the Dashboard when nothing, or something unknown, is asked for', () => {
    expect(readTab('')).toBe('dashboard');
    expect(readTab('?view=whatif')).toBe('dashboard');
  });

  it('keeps older links working', () => {
    expect(readTab('?mode=presenter')).toBe('flow');
    expect(readTab('?mode=operations')).toBe('operations');
  });

  it('writes one page parameter and keeps the others', () => {
    const next = tabUrl('http://city.test/dashboard?mode=presenter&api=x#top', 'audit');
    expect(next).toBe('/dashboard?api=x&view=audit#top');
    expect(readTab(new URL(next, 'http://city.test').search)).toBe('audit');
  });

  it('keeps what a page shows inside itself in the address, and drops it on another page', () => {
    const record = paramUrl('http://city.test/dashboard?view=history&api=x', { record: 'a.dec-1', tab: 'reports' });
    expect(record).toBe('/dashboard?view=history&api=x&record=a.dec-1&tab=reports');
    expect(paramUrl(`http://city.test${record}`, { record: null })).toBe('/dashboard?view=history&api=x&tab=reports');
    expect(tabUrl(`http://city.test${record}`, 'audit')).toBe('/dashboard?view=audit&api=x');
  });
});
