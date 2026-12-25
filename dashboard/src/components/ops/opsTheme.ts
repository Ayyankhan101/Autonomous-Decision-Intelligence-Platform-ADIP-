/**
 * City Ops HUD tokens — light (pastel WareTrack look) and dark (ADIP ops palette). Class strings for the
 * HUD cards. The 3D city has its own daylight look (`../city`) and takes nothing from here.
 * Keep the key sets of both themes identical (opsTheme.test.ts enforces it).
 */

export interface Theme {
  name: 'light' | 'dark';
  cls: Record<ClKey, string>;
}

type ClKey =
  | 'page'
  | 'card'
  | 'cardSoft'
  | 'heading'
  | 'text'
  | 'subtext'
  | 'faint'
  | 'divider'
  | 'zebraOdd'
  | 'input'
  | 'iconBtn'
  | 'iconBtnActive'
  | 'chipBase'
  | 'mono'
  | 'sceneChip'
  | 'bar'
  | 'barFill';

const LIGHT_CLS: Record<ClKey, string> = {
  page: 'bg-[#e6ebf8] text-slate-800',
  card: 'bg-white border-slate-200 shadow-[0_10px_30px_rgba(70,90,140,0.16)]',
  cardSoft: 'bg-slate-100 border-slate-200',
  heading: 'text-slate-900',
  text: 'text-slate-800',
  subtext: 'text-slate-500',
  faint: 'text-slate-400',
  divider: 'bg-slate-200',
  zebraOdd: 'odd:bg-slate-50',
  input: 'bg-slate-100 border-slate-200 text-slate-800 placeholder:text-slate-400',
  iconBtn: 'bg-white border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-100',
  iconBtnActive: 'bg-blue-600 border-blue-600 text-white',
  chipBase: 'border bg-white',
  mono: 'text-slate-700',
  sceneChip: 'bg-white/90 text-slate-700 border-slate-200 backdrop-blur',
  bar: 'bg-slate-200',
  barFill: 'bg-blue-500',
};

const DARK_CLS: Record<ClKey, string> = {
  page: 'bg-[#080d19] text-slate-200',
  card: 'bg-[#111b2e]/90 border-slate-700 backdrop-blur-md shadow-[0_10px_30px_rgba(0,0,0,0.34)]',
  cardSoft: 'bg-[#0d1525]/90 border-slate-700',
  heading: 'text-white',
  text: 'text-slate-200',
  subtext: 'text-slate-400',
  faint: 'text-slate-600',
  divider: 'bg-slate-700',
  zebraOdd: 'odd:bg-slate-800/35',
  input: 'bg-[#080d19]/90 border-slate-700 text-slate-200 placeholder:text-slate-500',
  iconBtn: 'bg-[#111b2e]/90 border-slate-700 text-slate-400 hover:text-cyan-300 hover:bg-slate-800',
  iconBtnActive: 'bg-cyan-500/90 border-cyan-400 text-slate-950',
  chipBase: 'border bg-[#111b2e]/90',
  mono: 'text-cyan-100',
  sceneChip: 'bg-[#0d1525]/90 text-slate-200 border-slate-700 backdrop-blur',
  bar: 'bg-slate-800',
  barFill: 'bg-cyan-400',
};

export const THEMES: Record<'light' | 'dark', Theme> = {
  light: { name: 'light', cls: LIGHT_CLS },
  dark: { name: 'dark', cls: DARK_CLS },
};

export type Tone = 'good' | 'bad' | 'warn' | 'info' | 'accent' | 'neutral';

const CHIP_TONES: Record<'light' | 'dark', Record<Tone, string>> = {
  light: {
    good: 'bg-emerald-50 text-emerald-700 border-emerald-300',
    bad: 'bg-rose-50 text-rose-700 border-rose-300',
    warn: 'bg-amber-50 text-amber-700 border-amber-300',
    info: 'bg-sky-50 text-sky-700 border-sky-300',
    accent: 'bg-blue-600 text-white border-blue-600',
    neutral: 'bg-slate-100 text-slate-600 border-slate-300',
  },
  dark: {
    good: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
    bad: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
    warn: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    info: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
    accent: 'bg-cyan-500/90 text-slate-950 border-cyan-400',
    neutral: 'bg-slate-800 text-slate-300 border-slate-700',
  },
};

export function chipClasses(theme: 'light' | 'dark', tone: Tone): string {
  return `${CHIP_TONES[theme][tone]} inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wide`;
}

import { useOpsStore } from './opsStore';

/** Subscribe to the active theme's HUD classes (moved here so opsUi.tsx
 * stays components-only for fast refresh). */
export function useCls() {
  const themeName = useOpsStore((s) => s.themeName);
  return THEMES[themeName].cls;
}
