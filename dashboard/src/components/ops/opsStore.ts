/**
 * City Ops view-state store (UI-only) — separate universe from topologyStore,
 * which is the backend→scene DATA projection. Never merge, never import this
 * in backend code. Theme persists in localStorage['jevcity-ops-theme'].
 */
import { create } from 'zustand';
import type { Zone } from '../../types/api';
import { kpiDeltasOf, type KpiDelta, type OpsKpis } from './opsData';

export interface Selection {
  kind: 'incident' | 'resource';
  id: string;
}

export interface FocusPoint {
  x: number;
  z: number;
}

const THEME_STORAGE_KEY = 'jevcity-ops-theme';

function loadTheme(): 'light' | 'dark' {
  try {
    if (typeof localStorage === 'undefined') return 'dark';
    const v = localStorage.getItem(THEME_STORAGE_KEY);
    return v === 'light' ? 'light' : 'dark'; // unknown/vanilla → dark default
  } catch {
    return 'dark';
  }
}

function persistTheme(name: 'light' | 'dark'): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(THEME_STORAGE_KEY, name);
  } catch {
    // storage unavailable (private mode) — theme stays session-only
  }
}

export type ListTab = 'units' | 'incidents' | 'decisions';

interface OpsState {
  themeName: 'light' | 'dark';
  toggleTheme: () => void;

  selection: Selection | null;
  select: (sel: Selection | null) => void;

  zoneFocus: Zone | null;
  setZoneFocus: (zone: Zone | null) => void;

  search: string;
  setSearch: (q: string) => void;

  zoom: number;
  zoomIn: () => void;
  zoomOut: () => void;

  autoRotate: boolean;
  toggleAutoRotate: () => void;

  viewResetNonce: number;
  resetView: () => void;

  focusPoint: FocusPoint | null;
  focusAt: (x: number, z: number) => void;

  listTab: ListTab;
  setListTab: (tab: ListTab) => void;

  alertsOpen: boolean;
  setAlertsOpen: (open: boolean) => void;

  overrideOpen: boolean;
  setOverrideOpen: (open: boolean) => void;

  /** poll-to-poll KPI deltas; null until the second live poll, never set by replay frames */
  kpiDeltas: Record<'open' | 'units' | 'auto' | 'holds', KpiDelta | null> | null;
  noteLivePoll: (snap: unknown, kpis: OpsKpis) => void;

  /** internal poll baseline (not part of the public view state) */
  _lastPoll: { snap: unknown; kpis: OpsKpis } | null;

  heatOn: boolean;
  toggleHeat: () => void;

  replayOpen: boolean;
  toggleReplay: () => void;

  replayT: number | null; // seconds on the sim timeline; null = live view
  setReplayT: (t: number | null) => void;

  playing: boolean;
  setPlaying: (p: boolean) => void;

  replaySpeed: number;
  cycleSpeed: () => void; // 1 → 4 → 16 → 1
}

export const useOpsStore = create<OpsState>((set, get) => ({
  themeName: loadTheme(),
  toggleTheme: () => {
    const next = get().themeName === 'light' ? 'dark' : 'light';
    persistTheme(next);
    set({ themeName: next });
  },

  selection: null,
  select: (sel) => set({ selection: sel }),

  zoneFocus: null,
  setZoneFocus: (zone) => set({ zoneFocus: zone }),

  search: '',
  setSearch: (q) => set({ search: q }),

  zoom: 56,
  zoomIn: () => set((s) => ({ zoom: Math.max(16, s.zoom * 0.86) })),
  zoomOut: () => set((s) => ({ zoom: Math.min(110, s.zoom * 1.14) })),

  autoRotate: false,
  toggleAutoRotate: () => set((s) => ({ autoRotate: !s.autoRotate })),

  viewResetNonce: 0,
  resetView: () =>
    set((s) => ({
      viewResetNonce: s.viewResetNonce + 1,
      zoom: 56,
      zoneFocus: null,
      focusPoint: null,
    })),

  focusPoint: null,
  focusAt: (x, z) =>
    set((s) => ({ focusPoint: { x, z }, zoom: 72, viewResetNonce: s.viewResetNonce + 1 })),

  listTab: 'incidents',
  setListTab: (tab) => set({ listTab: tab }),

  alertsOpen: false,
  setAlertsOpen: (open) => set({ alertsOpen: open }),

  overrideOpen: false,
  setOverrideOpen: (open) => set({ overrideOpen: open }),

  heatOn: false,
  toggleHeat: () => set((s) => ({ heatOn: !s.heatOn })),

  replayOpen: false,
  toggleReplay: () => set((s) => ({ replayOpen: !s.replayOpen, playing: false, replayT: null })),

  replayT: null,
  setReplayT: (t) => set({ replayT: t }),

  playing: false,
  setPlaying: (p) => set({ playing: p }),

  replaySpeed: 4,
  cycleSpeed: () => {
    const speeds = [1, 4, 16];
    const next = speeds[(speeds.indexOf(get().replaySpeed) + 1) % speeds.length];
    set({ replaySpeed: next });
  },
  kpiDeltas: null,
  noteLivePoll: (snap, kpis) => {
    const last = get()._lastPoll;
    if (last && last.snap === snap) return; // same poll — no new baseline
    set({
      kpiDeltas: last ? kpiDeltasOf(kpis, last.kpis) : null,
      _lastPoll: { snap, kpis },
    });
  },

  // internal: poll baseline (not part of the public view state)
  _lastPoll: null as { snap: unknown; kpis: OpsKpis } | null,
}));
