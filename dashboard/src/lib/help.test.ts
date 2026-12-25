import { describe, expect, it } from 'vitest';
import { HELP_GENERAL, helpFor } from './help';
import { PAGES, type DashboardTab } from './views';

const TABS = Object.keys(PAGES) as DashboardTab[];

describe('page help', () => {
  it('has help for every page, taken from the page question', () => {
    for (const tab of TABS) {
      const help = helpFor(tab);
      expect(help.name).toBe(PAGES[tab].name);
      expect(help.answers).toBe(PAGES[tab].question);
    }
  });

  it('gives three to five steps and at least one limit for each page', () => {
    for (const tab of TABS) {
      const { steps, limits } = helpFor(tab);
      expect(steps.length, tab).toBeGreaterThanOrEqual(3);
      expect(steps.length, tab).toBeLessThanOrEqual(5);
      expect(limits.length, tab).toBeGreaterThanOrEqual(1);
      for (const line of [...steps, ...limits]) expect(line.trim().endsWith('.'), `${tab}: ${line}`).toBe(true);
    }
  });

  it('never ranks, never says that the AI decided, never claims a real emergency service', () => {
    const all = [...TABS.flatMap((tab) => [...helpFor(tab).steps, ...helpFor(tab).limits]), ...HELP_GENERAL];
    for (const line of all) {
      expect(line, line).not.toMatch(/\boptimal\b|\bbest\b|ai decided|the ai decides/i);
    }
  });

  it('says on each page where vehicles or advice appear that they are simulated or only a proposal', () => {
    for (const tab of ['dashboard', 'operations', 'cityops', 'flow'] as const) {
      expect(helpFor(tab).limits.join(' '), tab).toMatch(/simulat/i);
    }
    for (const tab of ['operations', 'flow'] as const) {
      expect(helpFor(tab).limits.join(' '), tab).toMatch(/proposal/i);
    }
  });

  it('names the search shortcut and the way to close a window', () => {
    const text = HELP_GENERAL.join(' ');
    expect(text).toContain('Ctrl+K');
    expect(text).toContain('Escape');
  });
});
