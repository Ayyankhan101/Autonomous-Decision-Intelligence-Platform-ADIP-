/**
 * City Ops view-state store (UI-only): selection, filters, camera intent, theme.
 * Backend data comes from the polled App bundle, never from here.
 * Theme persists in localStorage['jevcity-ops-theme'].
 */
import { create } from 'zustand';
import type { ResourceType, Zone } from '../../types/api';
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
const DEFAULT_ZOOM = 56;
/** Shared by the +/- buttons and OrbitControls so wheel and buttons agree on the range. */
export const MIN_ZOOM = 16;
export const MAX_ZOOM = 9500;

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
export interface OpsLayerVisibility {
  zones: boolean;
  buildings: boolean;
  incidents: boolean;
  resources: boolean;
}

const RESOURCE_TYPES: ResourceType[] = ['ambulance', 'fire_truck', 'police_unit', 'flood_response_unit', 'traffic_management_unit'];

interface OpsState {
  quality:'low'|'medium'|'high';
  following:string|null;
  resetIndex:number;
  themeName: 'light' | 'dark';
  toggleTheme: () => void;

  selection: Selection | null;
  select: (sel: Selection | null) => void;

  zoneFocus: Zone | null;
  setZoneFocus: (zone: Zone | null) => void;

  search: string;
  setSearch: (q: string) => void;

  /** DOM overlay that hosts drei <Html> labels; a stable owner-controlled target
   * keeps their mount/unmount from racing the Canvas wrapper. */
  htmlHost: HTMLElement | null;
  setHtmlHost: (el: HTMLElement | null) => void;

  /** orthographic camera zoom: larger = closer */
  zoom: number;
  zoomIn: () => void;
  zoomOut: () => void;

  resetView: () => void;

  focusPoint: FocusPoint | null;
  focusAt: (x: number, z: number) => void;

  listTab: ListTab;
  setListTab: (tab: ListTab) => void;

  /** poll-to-poll KPI deltas; null until the second live poll */
  kpiDeltas: Record<'open' | 'units' | 'auto' | 'holds', KpiDelta | null> | null;
  noteLivePoll: (snap: unknown, kpis: OpsKpis) => void;

  /** internal poll baseline (not part of the public view state) */
  _lastPoll: { snap: unknown; kpis: OpsKpis } | null;

  heatOn: boolean;
  toggleHeat: () => void;

  layers: OpsLayerVisibility;
  toggleLayer: (layer: keyof OpsLayerVisibility) => void;
  resourceTypes: Record<ResourceType, boolean>;
  toggleResourceType: (type: ResourceType) => void;
}

export const useOpsStore = create<OpsState>((set, get) => ({
  themeName: loadTheme(),quality:'medium',following:null,resetIndex:0,
  toggleTheme: () => {
    const next = get().themeName === 'light' ? 'dark' : 'light';
    persistTheme(next);
    set({ themeName: next });
  },

  selection: null,
  select: (sel) => set({ selection: sel,following:null }),

  zoneFocus: null,
  setZoneFocus: (zone) => set({ zoneFocus: zone,focusPoint:null,following:null,zoom:zone?120:DEFAULT_ZOOM }),

  search: '',
  setSearch: (q) => set({ search: q }),

  htmlHost: null,
  setHtmlHost: (el) => set({ htmlHost: el }),

  zoom: 1120,
  zoomIn: () => set((s) => ({ zoom: Math.min(MAX_ZOOM, s.zoom * 1.14) })),
  zoomOut: () => set((s) => ({ zoom: Math.max(MIN_ZOOM, s.zoom * 0.86) })),

  resetView: () => set(s=>({ zoom: DEFAULT_ZOOM, zoneFocus: null, focusPoint: null,following:null,resetIndex:s.resetIndex+1 })),

  focusPoint: {x:-.68,z:.2},
  focusAt: (x, z) => set({ focusPoint: { x, z }, zoom: 620,following:null }),

  listTab: 'incidents',
  setListTab: (tab) => set({ listTab: tab }),

  heatOn: false,
  toggleHeat: () => set((s) => ({ heatOn: !s.heatOn })),

  layers: { zones: true, buildings: true, incidents: true, resources: true },
  toggleLayer: (layer) => set((s) => ({ layers: { ...s.layers, [layer]: !s.layers[layer] } })),
  resourceTypes: Object.fromEntries(RESOURCE_TYPES.map((type) => [type, true])) as Record<ResourceType, boolean>,
  toggleResourceType: (type) => set((s) => ({ resourceTypes: { ...s.resourceTypes, [type]: !s.resourceTypes[type] } })),

  kpiDeltas: null,
  noteLivePoll: (snap, kpis) => {
    const last = get()._lastPoll;
    if (last && last.snap === snap) return; // same poll — no new baseline
    set({
      kpiDeltas: last ? kpiDeltasOf(kpis, last.kpis) : null,
      _lastPoll: { snap, kpis },
    });
  },

  _lastPoll: null as { snap: unknown; kpis: OpsKpis } | null,
}));
