/**
 * City Ops view-state store (UI-only): selection, filters, camera intent.
 * Backend data comes from the polled App bundle, never from here.
 * A 'jevcity-ops-theme' value left in localStorage by an earlier version is ignored; the app's own choice is in `lib/theme.ts`.
 * `zoom` keeps the scale of the old orthographic scene (larger = closer). The 3D city turns it into a
 * camera distance (`city/camera.ts`), so the Presenter, the map and the case panel keep writing the same numbers.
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
  /** Places that the 3D camera shows together. Without them it looks at the point itself. */
  around?: readonly { x: number; z: number }[];
}

/** Whole city. */
const DEFAULT_ZOOM = 56;
/** The old city: the view that a new session starts in. */
export const OLD_CITY: FocusPoint = { x: -0.4, z: -0.1 };
export const OLD_CITY_ZOOM = 890;
/** The range of `zoom`. */
export const MIN_ZOOM = 16;
export const MAX_ZOOM = 9500;

export type OpsQuality = 'low' | 'medium' | 'high';
/** What the 3D city shows besides incidents and units. Traffic is illustrative, so it starts off. */
export interface CityLayers {
  routes: boolean;
  traffic: boolean;
  trees: boolean;
  names: boolean;
  stations: boolean;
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
  quality: OpsQuality;
  /** The person picked a quality by hand: the scene never lowers it by itself. */
  qualityChosen: boolean;
  /** The scene lowered the quality because this computer draws slowly. */
  qualityLowered: boolean;
  /** Even the lowest quality is slow: motion that nobody asked for is drawn once a second. */
  drawCrawl: boolean;
  following:string|null;
  /** Hides the route of the selected incident on both maps: the Presenter has not reached the choice of a unit. */
  quietRoutes:boolean;
  /** The incident whose priority the Presenter has not told yet: both maps draw it without one. */
  untold:string|null;
  resetIndex:number;

  selection: Selection | null;
  select: (sel: Selection | null) => void;

  zoneFocus: Zone | null;
  setZoneFocus: (zone: Zone | null) => void;

  search: string;
  setSearch: (q: string) => void;

  /** Layers of the 3D city. The map layers below belong to the HUD. */
  view: CityLayers;
  toggleView: (layer: keyof CityLayers) => void;

  /** larger = closer */
  zoom: number;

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
  quality:'high',qualityChosen:false,qualityLowered:false,drawCrawl:false,following:null,quietRoutes:false,untold:null,resetIndex:0,

  selection: null,
  select: (sel) => set({ selection: sel,following:null }),

  zoneFocus: null,
  setZoneFocus: (zone) => set({ zoneFocus: zone,focusPoint:null,following:null,zoom:zone?120:DEFAULT_ZOOM }),

  search: '',
  setSearch: (q) => set({ search: q }),

  view: { routes: true, traffic: false, trees: true, names: true, stations: true },
  toggleView: (layer) => set((s) => ({ view: { ...s.view, [layer]: !s.view[layer] } })),

  zoom: OLD_CITY_ZOOM,

  resetView: () => set(s=>({ zoom: DEFAULT_ZOOM, zoneFocus: null, focusPoint: null,following:null,resetIndex:s.resetIndex+1 })),

  focusPoint: OLD_CITY,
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
