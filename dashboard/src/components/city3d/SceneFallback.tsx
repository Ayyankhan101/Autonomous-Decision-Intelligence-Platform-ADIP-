import React from 'react';
import { AlertTriangle, RefreshCw, Map as MapIcon } from 'lucide-react';
import type { DecisionRecord, IncidentRecord, Resource } from '../../types/api';
import { PeshawarMap } from '../PeshawarMap';

interface SceneFallbackProps {
  reason: string;
  retry: () => void;
  incidents: IncidentRecord[];
  decisions: DecisionRecord[];
  resources: Resource[];
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
}

/**
 * 2D operational fallback shown when WebGL is unavailable or the 3D context
 * cannot be recovered. Renders the existing Leaflet map at full bleed so the
 * command workflow is never blocked by a renderer failure.
 */
export const SceneFallback: React.FC<SceneFallbackProps> = ({
  reason,
  retry,
  incidents,
  decisions,
  resources,
  selectedIncidentId,
  onSelectIncident,
}) => {
  return (
    <div className="w-full h-full relative">
      <div className="w-full h-full">
        <PeshawarMap
          incidents={incidents}
          decisions={decisions}
          resources={resources}
          selectedIncidentId={selectedIncidentId}
          onSelectIncident={onSelectIncident}
        />
      </div>

      <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[500] hud-panel px-3.5 py-2 rounded-lg border border-amber-500/40 flex items-center gap-3 max-w-[92%]">
        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
        <div className="text-[11px] font-mono leading-tight">
          <div className="text-amber-200 font-bold flex items-center gap-1.5">
            <MapIcon className="w-3 h-3" />
            2D FALLBACK VIEW — 3D CITY UNAVAILABLE
          </div>
          <div className="text-slate-400">{reason}</div>
        </div>
        <button
          type="button"
          onClick={retry}
          className="ml-2 shrink-0 px-2.5 py-1 rounded-md text-[10px] font-mono font-semibold text-cyan-300 hover:text-white border border-cyan-500/40 flex items-center gap-1.5 transition-all"
        >
          <RefreshCw className="w-3 h-3" />
          Retry 3D
        </button>
      </div>
    </div>
  );
};
