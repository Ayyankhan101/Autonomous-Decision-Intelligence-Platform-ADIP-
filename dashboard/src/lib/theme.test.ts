import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_KEY, followTheme, getTheme, setTheme } from './theme';

const saved = new Map<string, string>();
const bar = { setAttribute: vi.fn() };

beforeEach(() => {
  saved.clear();
  vi.stubGlobal('document', { documentElement: { dataset: {} }, querySelector: () => bar });
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) });
});
afterEach(() => vi.unstubAllGlobals());

describe('theme', () => {
  it('is dark until the page says light', () => {
    expect(getTheme()).toBe('dark');
    document.documentElement.dataset.theme = 'light';
    expect(getTheme()).toBe('light');
  });

  it('sets the page and the browser bar, and remembers the choice', () => {
    setTheme('light');
    expect(getTheme()).toBe('light');
    expect(bar.setAttribute).toHaveBeenLastCalledWith('content', '#f3f6fb');
    expect(saved.get(THEME_KEY)).toBe('light');
  });

  it('still switches when the browser blocks storage', () => {
    vi.stubGlobal('localStorage', {
      setItem: () => {
        throw new Error('blocked');
      },
    });
    setTheme('light');
    expect(getTheme()).toBe('light');
  });

  it('follows another tab, and the system until something is chosen', () => {
    const on: Record<string, (event: object) => void> = {};
    const listen = (name: string, run: (event: object) => void) => (on[name] = run);
    vi.stubGlobal('window', { addEventListener: listen, matchMedia: () => ({ addEventListener: listen }) });
    followTheme();
    on.change({ matches: true });
    expect(getTheme()).toBe('light');
    on.storage({ key: THEME_KEY, newValue: 'dark' });
    expect(getTheme()).toBe('dark');
    expect(saved.size).toBe(0);
    on.storage({ key: THEME_KEY, newValue: 'pink' });
    on.storage({ key: 'other', newValue: 'light' });
    saved.set(THEME_KEY, 'dark');
    on.change({ matches: true });
    expect(getTheme()).toBe('dark');
  });
});
