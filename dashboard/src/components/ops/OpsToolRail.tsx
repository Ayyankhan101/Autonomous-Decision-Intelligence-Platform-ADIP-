/**
 * Vertical tool rail: zoom ±, reset view, heat toggle, fullscreen. Fullscreen
 * uses the standard WebView API (documentElement.requestFullscreen) — reported
 * honestly when unavailable.
 */
import { useState } from 'react';
import { Flame, Layers, Maximize, Minus, Plus, RotateCcw } from 'lucide-react';
import type { ResourceType } from '../../types/api';
import { useOpsStore } from './opsStore';
import { IconBtn } from './opsUi';

const RESOURCE_FILTERS: Array<{ type: ResourceType; label: string }> = [
  { type: 'ambulance', label: 'Ambulances' },
  { type: 'fire_truck', label: 'Fire trucks' },
  { type: 'police_unit', label: 'Police units' },
  { type: 'flood_response_unit', label: 'Flood response' },
  { type: 'traffic_management_unit', label: 'Traffic units' },
];

export function OpsToolRail() {
  const zoomIn = useOpsStore((s) => s.zoomIn);
  const zoomOut = useOpsStore((s) => s.zoomOut);
  const resetView = useOpsStore((s) => s.resetView);
  const heatOn = useOpsStore((s) => s.heatOn);
  const toggleHeat = useOpsStore((s) => s.toggleHeat);
  const layers = useOpsStore((s) => s.layers);
  const toggleLayer = useOpsStore((s) => s.toggleLayer);
  const resourceTypes = useOpsStore((s) => s.resourceTypes);
  const toggleResourceType = useOpsStore((s) => s.toggleResourceType);
  const [fsError, setFsError] = useState<string | null>(null);
  const [layersOpen, setLayersOpen] = useState(false);

  const fullscreen = () => {
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    try {
      if (document.fullscreenElement) {
        void document.exitFullscreen();
      } else if (el.requestFullscreen) {
        void el.requestFullscreen();
      } else if (el.webkitRequestFullscreen) {
        el.webkitRequestFullscreen();
      } else {
        setFsError('fullscreen unavailable in this browser');
        setTimeout(() => setFsError(null), 2500);
      }
    } catch {
      setFsError('fullscreen blocked');
      setTimeout(() => setFsError(null), 2500);
    }
  };

  return (
    <div
      className="pointer-events-auto absolute left-2 top-1/2 z-20 flex -translate-y-1/2 flex-col gap-1.5 rounded-lg border border-slate-300/70 bg-white/90 p-1 shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-950/85"
      data-testid="ops-tool-rail"
    >
      <IconBtn icon={Plus} onClick={zoomIn} title="zoom in" testid="ops-zoom-in" />
      <IconBtn icon={Minus} onClick={zoomOut} title="zoom out" testid="ops-zoom-out" />
      <IconBtn icon={RotateCcw} onClick={resetView} title="reset view" testid="ops-reset-view" />
      <IconBtn icon={Layers} onClick={() => setLayersOpen((open) => !open)} active={layersOpen} title="map layers and resource filters" testid="ops-layers" />
      <IconBtn icon={Flame} onClick={toggleHeat} active={heatOn} title="heat overlay" testid="ops-heat" />
      <IconBtn icon={Maximize} onClick={fullscreen} title="fullscreen" testid="ops-fullscreen" />
      {fsError && (
        <div className="absolute left-11 top-full mt-1 w-40 rounded border border-amber-400 bg-amber-50 px-2 py-1 font-mono text-[9px] text-amber-700 shadow dark:bg-amber-500/15 dark:text-amber-300">
          {fsError}
        </div>
      )}
      <small className="px-0.5 text-center font-mono text-[7px] tracking-tight text-slate-400">OSM ODbL</small>
      {layersOpen && <div id="ops-layer-panel" className="absolute left-11 top-0 max-h-72 overflow-auto w-56 rounded-lg border border-slate-300 bg-white/95 p-3 text-slate-800 shadow-xl backdrop-blur dark:border-slate-700 dark:bg-slate-950/95 dark:text-slate-200" data-testid="ops-layer-panel">
        <div className="mb-2 border-b border-slate-200 pb-2 font-mono text-[10px] uppercase tracking-widest text-slate-500 dark:border-slate-700 dark:text-slate-400">Map layers</div>
        {([
          ['zones', 'Zone boundaries & labels'],
          ['buildings', 'City buildings'],
          ['incidents', 'Incident markers'],
          ['resources', 'Emergency units'],
        ] as const).map(([layer, label]) => <button key={layer} type="button" aria-pressed={layers[layer]} onClick={() => toggleLayer(layer)} className="flex min-h-9 w-full items-center justify-between gap-2 rounded px-1.5 text-left text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800">
          <span>{label}</span><span className={layers[layer] ? 'text-emerald-500' : 'text-slate-400'}>{layers[layer] ? 'On' : 'Off'}</span>
        </button>)}
        <div className="mb-1 mt-2 border-b border-slate-200 pb-2 font-mono text-[10px] uppercase tracking-widest text-slate-500 dark:border-slate-700 dark:text-slate-400">Emergency unit filters</div>
        {RESOURCE_FILTERS.map(({ type, label }) => <button key={type} type="button" aria-pressed={resourceTypes[type]} onClick={() => toggleResourceType(type)} className="flex min-h-9 w-full items-center justify-between gap-2 rounded px-1.5 text-left text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800">
          <span>{label}</span><span className={resourceTypes[type] ? 'text-emerald-500' : 'text-slate-400'}>{resourceTypes[type] ? 'Shown' : 'Hidden'}</span>
        </button>)}
      </div>}
    </div>
  );
}
