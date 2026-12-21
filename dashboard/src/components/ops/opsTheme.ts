/**
 * City Ops visual tokens — light (pastel WareTrack look) and dark (ADIP ops palette).
 * Scene hex values are consumed by OpsScene; class strings by the HUD cards.
 * Keep the key sets of both themes identical (opsTheme.test.ts enforces it).
 */

export interface SceneTokens {
  background: string;
  fog: string;
  ground: string;
  road: string;
  roadLine: string;
  district: string;
  districtEdge: string;
  building: string;
  buildingRoof: string;
  window: string;
  tree: string;
  trunk: string;
  urban: string;
  accent: string;
  ambient: string;
  sun: string;
  emissiveWindows: boolean;
}

export interface Theme {
  name: 'light' | 'dark';
  scene: SceneTokens;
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

const LIGHT_SCENE: SceneTokens = {
  background: '#e6ebf8',
  fog: '#e6ebf8',
  ground: '#dfe6f5',
  road: '#a5b0c8',
  roadLine: '#ffffff',
  district: '#f1f4fb',
  districtEdge: '#b9c4dd',
  building: '#cfd8ee',
  buildingRoof: '#b3c0e0',
  window: '#7f93c2',
  tree: '#9fd0a4',
  trunk: '#8a7355',
  urban: '#c3cee8',
  accent: '#2266ff',
  ambient: '#e8edf9',
  sun: '#ffffff',
  emissiveWindows: false,
};

const DARK_SCENE: SceneTokens = {
  background: '#a9d2e8',
  fog: '#c9e0ed',
  ground: '#738779',
  road: '#364653',
  roadLine: '#f2e8c7',
  district: '#7c9a91',
  districtEdge: '#657f80',
  building: '#a5b5c1',
  buildingRoof: '#788895',
  window: '#526d81',
  tree: '#76977a',
  trunk: '#735d49',
  urban: '#bac3b7',
  accent: '#22d3ee',
  ambient: '#f3f5ef',
  sun: '#fff0d5',
  emissiveWindows: false,
};

export const THEMES: Record<'light' | 'dark', Theme> = {
  light: { name: 'light', scene: LIGHT_SCENE, cls: LIGHT_CLS },
  dark: { name: 'dark', scene: DARK_SCENE, cls: DARK_CLS },
};

export const ATMOSPHERES = {
  daylight: {...DARK_SCENE, ground:'#788788', road:'#38434f', urban:'#87949a'},
  dusk: {...DARK_SCENE, background:'#1c2951', fog:'#37466a', ground:'#484d65',
    road:'#263149', urban:'#747d90', district:'#6e86a1', districtEdge:'#738ba9',
    ambient:'#b8c7ff', sun:'#ffc89a', emissiveWindows:true},
  intelligence: {...DARK_SCENE, background:'#101c2d', fog:'#182944', ground:'#253248',
    road:'#233755', urban:'#404d68', district:'#45648a', districtEdge:'#6dabc4',
    roadLine:'#89bbca', ambient:'#a6c8ff', sun:'#a5c9ff', emissiveWindows:true},
} satisfies Record<string,SceneTokens>;
export type Atmosphere = keyof typeof ATMOSPHERES;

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

/** Linear hex mix, t in [0,1]. Used by heat coloring and tone shading. */
export function mixHex(a: string, b: string, t: number): string {
  const c = Math.min(1, Math.max(0, t));
  const pa = a.replace('#', '');
  const pb = b.replace('#', '');
  const ch = (s: string, i: number) => parseInt(s.slice(i * 2, i * 2 + 2), 16);
  const out = [0, 1, 2]
    .map((i) => Math.round(ch(pa, i) + (ch(pb, i) - ch(pa, i)) * c))
    .map((v) => v.toString(16).padStart(2, '0'));
  return `#${out.join('')}`;
}
