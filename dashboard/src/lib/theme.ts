import { useSyncExternalStore } from 'react';

export type ThemeName = 'light' | 'dark';

/** `index.html` reads the same key before the first paint. */
export const THEME_KEY = 'jevcity-theme';
/** The browser's own bar on a phone. */
const BAR: Record<ThemeName, string> = { light: '#f3f6fb', dark: '#070b16' };
const listeners = new Set<() => void>();

/** `data-theme` on <html> is the only place that holds it, so the styles and the code cannot disagree. */
export const getTheme = (): ThemeName => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

function show(theme: ThemeName): void {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR[theme]);
  listeners.forEach((listener) => listener());
}

export function setTheme(theme: ThemeName): void {
  show(theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // The browser blocks storage: the choice holds until the page is closed.
  }
}

/** Follows a choice made in another tab, and the system setting while nothing was chosen. */
export function followTheme(): void {
  window.addEventListener('storage', ({ key, newValue }) => {
    if (key === THEME_KEY && (newValue === 'light' || newValue === 'dark')) show(newValue);
  });
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', ({ matches }) => {
    try {
      if (localStorage.getItem(THEME_KEY)) return;
    } catch {
      return;
    }
    show(matches ? 'light' : 'dark');
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const useTheme = (): ThemeName => useSyncExternalStore(subscribe, getTheme);
