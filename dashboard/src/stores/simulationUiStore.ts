import { create } from 'zustand';
import type { Zone } from '../types/api';

export type ViewportMode = '3d' | '2d' | 'split';
export type CameraPreset = 'overview' | 'focus_incident' | 'focus_district';
export type InspectorTab = 'overview' | 'signals' | 'laya' | 'policy' | 'lineage' | 'evidence';
export type SidebarTab = 'incidents' | 'fleet' | 'controls';

export interface LayerVisibility {
  incidents: boolean;
  resources: boolean;
  districts: boolean;
  buildings: boolean;
  grid: boolean;
  labels: boolean;
}

interface SimulationUiState {
  // Selected incident
  selectedIncidentId: string | null;
  setSelectedIncidentId: (id: string | null) => void;

  // Viewport mode: 3D city scene vs 2D Leaflet map vs Split
  viewportMode: ViewportMode;
  setViewportMode: (mode: ViewportMode) => void;

  // Camera & Spatial Focus
  cameraPreset: CameraPreset;
  setCameraPreset: (preset: CameraPreset) => void;
  activeDistrict: Zone | null;
  setActiveDistrict: (zone: Zone | null) => void;

  // 3D Scene Layer Toggles
  layers: LayerVisibility;
  toggleLayer: (layer: keyof LayerVisibility) => void;
  setLayer: (layer: keyof LayerVisibility, visible: boolean) => void;

  // Inspector & Pipeline
  activeInspectorTab: InspectorTab;
  setActiveInspectorTab: (tab: InspectorTab) => void;
  pipelineStage: number; // 0 to 7
  setPipelineStage: (stage: number) => void;
  pipelineAutoPlay: boolean;
  setPipelineAutoPlay: (playing: boolean) => void;
  playbackSpeed: number;
  setPlaybackSpeed: (speed: number) => void;

  // Left Sidebar sub-tab
  sidebarTab: SidebarTab;
  setSidebarTab: (tab: SidebarTab) => void;

  // Filter query in incident list
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  priorityFilter: string; // 'ALL' | 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'
  setPriorityFilter: (p: string) => void;
}

export const useSimulationUiStore = create<SimulationUiState>((set) => ({
  selectedIncidentId: null,
  setSelectedIncidentId: (id) =>
    set({
      selectedIncidentId: id,
      cameraPreset: id ? 'focus_incident' : 'overview',
      pipelineStage: 0,
    }),

  viewportMode: '3d',
  setViewportMode: (viewportMode) => set({ viewportMode }),

  cameraPreset: 'overview',
  setCameraPreset: (cameraPreset) => set({ cameraPreset }),
  activeDistrict: null,
  setActiveDistrict: (activeDistrict) =>
    set({
      activeDistrict,
      cameraPreset: activeDistrict ? 'focus_district' : 'overview',
    }),

  layers: {
    incidents: true,
    resources: true,
    districts: true,
    buildings: true,
    grid: true,
    labels: true,
  },
  toggleLayer: (layer) =>
    set((s) => ({
      layers: { ...s.layers, [layer]: !s.layers[layer] },
    })),
  setLayer: (layer, visible) =>
    set((s) => ({
      layers: { ...s.layers, [layer]: visible },
    })),

  activeInspectorTab: 'overview',
  setActiveInspectorTab: (activeInspectorTab) => set({ activeInspectorTab }),
  pipelineStage: 0,
  setPipelineStage: (pipelineStage) => set({ pipelineStage }),
  pipelineAutoPlay: false,
  setPipelineAutoPlay: (pipelineAutoPlay) => set({ pipelineAutoPlay }),
  playbackSpeed: 1,
  setPlaybackSpeed: (playbackSpeed) => set({ playbackSpeed }),

  sidebarTab: 'incidents',
  setSidebarTab: (sidebarTab) => set({ sidebarTab }),

  searchQuery: '',
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  priorityFilter: 'ALL',
  setPriorityFilter: (priorityFilter) => set({ priorityFilter }),
}));
