import React from 'react';
import {
  Compass,
  Layers,
  Map as MapIcon,
  Split,
} from 'lucide-react';
import type {
  DecisionRecord,
  IncidentRecord,
  Resource,
} from '../types/api';
import { PeshawarMap } from './PeshawarMap';
import { City3DScene } from './city3d/City3DScene';
import { useSimulationUiStore } from '../stores/simulationUiStore';

interface CommandViewportProps {
  incidents: IncidentRecord[];
  decisions: DecisionRecord[];
  resources: Resource[];
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  onClearSelection?: () => void;
  newIncidentIds?: string[];
}

export const CommandViewport: React.FC<CommandViewportProps> = ({
  incidents,
  decisions,
  resources,
  selectedIncidentId,
  onSelectIncident,
  onClearSelection,
  newIncidentIds,
}) => {
  const viewportMode = useSimulationUiStore((s) => s.viewportMode);
  const setViewportMode = useSimulationUiStore((s) => s.setViewportMode);
  const layers = useSimulationUiStore((s) => s.layers);
  const toggleLayer = useSimulationUiStore((s) => s.toggleLayer);

  return (
    <div className="hud-panel relative flex h-full min-h-[360px] flex-col overflow-hidden rounded-xl border border-slate-800/60 shadow-sm">
      {/* Viewport Control Bar */}
      <div className="px-3.5 py-2 border-b border-cyan-500/20 bg-slate-950/70 backdrop-blur-md flex flex-wrap items-center justify-between gap-2 z-10">
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse shadow-[0_0_8px_rgba(6,182,212,0.8)]" />
          <h3 className="text-xs font-bold uppercase tracking-wider font-mono text-slate-200">
            Peshawar Tactical Grid & Surveillance
          </h3>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-950/90 text-cyan-300 border border-cyan-800/50">
            {incidents.length} active
          </span>
        </div>

        {/* Tactical Controls: Layer Toggles & Mode */}
        <div className="flex items-center gap-2">
          {/* Layer visibility buttons */}
          <div className="hidden sm:flex items-center gap-1 bg-slate-900/80 px-2 py-1 rounded-md border border-slate-800 text-[10px] font-mono">
            <span className="text-slate-500 mr-1 flex items-center gap-1">
              <Layers className="w-3 h-3" /> Layers:
            </span>
            <button
              onClick={() => toggleLayer('incidents')}
              className={`px-1.5 py-0.5 rounded transition-all ${
                layers.incidents
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              Incidents
            </button>
            <button
              onClick={() => toggleLayer('resources')}
              className={`px-1.5 py-0.5 rounded transition-all ${
                layers.resources
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              Fleet
            </button>
            <button
              onClick={() => toggleLayer('districts')}
              className={`px-1.5 py-0.5 rounded transition-all ${
                layers.districts
                  ? 'bg-violet-500/20 text-violet-300 border border-violet-500/40'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              Districts
            </button>
          </div>

          {/* Viewport Mode pills */}
          <div className="flex bg-slate-900/90 p-0.5 rounded-md border border-slate-800 text-[10px] font-mono">
            <button
              onClick={() => setViewportMode('3d')}
              className={`px-2 py-0.5 rounded flex items-center gap-1 transition-all ${
                viewportMode === '3d'
                  ? 'bg-cyan-600 text-white shadow font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Compass className="w-3 h-3" />
              <span>3D</span>
            </button>
            <button
              onClick={() => setViewportMode('2d')}
              className={`px-2 py-0.5 rounded flex items-center gap-1 transition-all ${
                viewportMode === '2d'
                  ? 'bg-cyan-600 text-white shadow font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <MapIcon className="w-3 h-3" />
              <span>2D</span>
            </button>
            <button
              onClick={() => setViewportMode('split')}
              className={`px-2 py-0.5 rounded flex items-center gap-1 transition-all ${
                viewportMode === 'split'
                  ? 'bg-cyan-600 text-white shadow font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Split className="w-3 h-3" />
              <span>Split</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Viewport Content */}
      <div className="flex-1 w-full relative overflow-hidden bg-slate-950">
        {viewportMode === '2d' && (
          <div className="w-full h-full">
            <PeshawarMap
              incidents={incidents}
              decisions={decisions}
              resources={resources}
              selectedIncidentId={selectedIncidentId}
              onSelectIncident={onSelectIncident}
              newIncidentIds={newIncidentIds}
            />
          </div>
        )}

        {viewportMode === '3d' && (
          <div className="w-full h-full relative">
            <City3DScene
              incidents={incidents}
              decisions={decisions}
              resources={resources}
              selectedIncidentId={selectedIncidentId}
              onSelectIncident={onSelectIncident}
              onClearSelection={onClearSelection}
            />
          </div>
        )}

        {viewportMode === 'split' && (
          <div className="w-full h-full grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-cyan-500/20">
            <div className="w-full h-full relative">
              <City3DScene
                incidents={incidents}
                decisions={decisions}
                resources={resources}
                selectedIncidentId={selectedIncidentId}
                onSelectIncident={onSelectIncident}
                onClearSelection={onClearSelection}
              />
            </div>
            <div className="w-full h-full relative">
              <PeshawarMap
                incidents={incidents}
                decisions={decisions}
                resources={resources}
                selectedIncidentId={selectedIncidentId}
                onSelectIncident={onSelectIncident}
                newIncidentIds={newIncidentIds}
              />
            </div>
          </div>
        )}

        {/* Scanlines tactical overlay */}
        <div className="pointer-events-none absolute inset-0 scanlines opacity-50 z-20" />
      </div>

      {/* Legend Footer */}
      <div className="px-3.5 py-1.5 border-t border-cyan-500/15 bg-slate-950/80 backdrop-blur-md flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[10px] font-mono text-slate-400 z-10">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-rose-400 animate-pulse" />
            <span className="text-slate-300">Critical</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            <span className="text-slate-300">High</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-yellow-400" />
            <span className="text-slate-300">Medium</span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-sky-400" />
            <span className="text-slate-300">Low</span>
          </span>
        </div>

        <div className="flex items-center gap-x-3 text-[9px] text-slate-500">
          <span>▲ Ambulance</span>
          <span>■ Fire</span>
          <span>● Police</span>
          <span>◆ Flood</span>
          <span>▬ Traffic</span>
        </div>
      </div>
    </div>
  );
};
