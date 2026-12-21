/**
 * City Ops view shell: orthographic Canvas + HUD cards. Read-mostly 3D view of
 * the polled App bundle; actions (override) are delegated to the Command tab's
 * single, contract-correct OverrideModal via `onOverride`.
 * While the API is unreachable the last polled data stays on screen under an
 * amber STALE banner (never shown as live). Desktop-first.
 */
import { Component, Suspense, useState, type ReactNode } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OpsSnapshot } from './opsData';
import { useOpsStore, MIN_ZOOM, MAX_ZOOM } from './opsStore';
import { OpsScene } from './OpsScene';
import { useForwardBeaconWheel } from './useForwardBeaconWheel';
import { OpsTopBar } from './OpsTopBar';
import { OpsKpiCards } from './OpsKpiCards';
import { OpsInspector } from './OpsInspector';
import { OpsToolRail } from './OpsToolRail';
import { OpsLifecycleStepper } from './OpsLifecycleStepper';
import { OpsResourcePanel } from './OpsResourcePanel';
import { OpsMinimap } from './OpsMinimap';
import { type Atmosphere, THEMES } from './opsTheme';

export interface OpsViewProps {
  presenting?:boolean;
  onManualCamera?:()=>void;
  snapshot: OpsSnapshot | null;
  isConnected: boolean;
  /** open the shared override modal for this incident's latest decision */
  onOverride?: (incidentId: string) => void;
  onOpenInCommand?: (kind: 'incident' | 'resource', id: string) => void;
}

class OpsErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full items-center justify-center p-8">
          <div
            data-testid="ops-error-boundary"
            className="max-w-md rounded-lg border border-rose-400 bg-rose-50 p-6 text-center text-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
          >
            <div className="font-mono text-sm uppercase tracking-widest">3D rendering unavailable · Select 2D Map above to continue</div>
            <p className="mt-2 text-xs opacity-80">
              {this.state.error.message || 'unexpected render error'} — other tabs are unaffected.
            </p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function OpsView({ presenting,onManualCamera,snapshot, isConnected, onOverride, onOpenInCommand }: OpsViewProps) {
  const themeName = useOpsStore((s) => s.themeName);
  const setHtmlHost = useOpsStore((s) => s.setHtmlHost); // stable action: ref is attached once
  useForwardBeaconWheel(useOpsStore((s) => s.htmlHost)); // wheel over a marker still zooms
  const [ambientTraffic,setAmbientTraffic]=useState(false);
  const [atmosphere,setAtmosphere]=useState<Atmosphere>(presenting?'dusk':'intelligence');
  const quality=useOpsStore(s=>s.quality)
  const cls = THEMES[themeName].cls;

  // nothing has ever been polled and the API is down: say so, draw nothing
  const nothingPolled =
    !snapshot ||
    (!snapshot.incidents.length && !snapshot.decisions.length && !snapshot.resources.length);
  const view: OpsSnapshot | null = !isConnected && nothingPolled ? null : snapshot;
  const stale = !isConnected && view !== null;

  return (
    <OpsErrorBoundary>
      <div
        className={`ops-view-shell relative flex h-full min-h-[480px] w-full flex-col overflow-hidden rounded-lg ${cls.page} ${
          themeName === 'dark' ? 'dark' : ''
        }`}
        data-testid="ops-view-root"
      >
        {stale && (
          <div
            data-testid="ops-stale-banner"
            className="absolute left-1/2 top-3 z-30 -translate-x-1/2 rounded border border-amber-400 bg-amber-100 px-3 py-1.5 font-mono text-[11px] uppercase tracking-widest text-amber-800 shadow dark:bg-amber-500/20 dark:text-amber-200 dark:border-amber-500/60"
          >
            ⚠ CONNECTION LOST — SHOWING LAST DATA
          </div>
        )}
        {!view && (
          <div className="flex h-full items-center justify-center" data-testid="ops-awaiting">
            <div className={`rounded-lg border ${cls.card} px-6 py-4 font-mono text-xs uppercase tracking-widest ${cls.subtext}`}>
              AWAITING TELEMETRY
            </div>
          </div>
        )}

        {view && (
          <>
            {!presenting && <><OpsTopBar snapshot={view} live={isConnected} />
            <OpsKpiCards snapshot={view} live={isConnected} /></>}
            <div id="ops-viewport" className="relative min-h-0 w-full flex-1 overflow-hidden">
              <div className="absolute inset-0">
                <Canvas
                  frameloop="demand"
                  orthographic
                  key={quality}
                  fallback={<p>WebGL unavailable. Choose 2D Map above.</p>}
                  shadows={quality==='high'}
                  gl={{ antialias: quality==='high' }}
                  dpr={quality==='low'?.8:quality==='medium'?1:[1,1.5]}
                  camera={{ position: [23, 27, 44], zoom: useOpsStore.getState().zoom, near: .1, far: 130 }}
                >
                  <Suspense fallback={null}>
                    <OpsScene snapshot={view} ambientTraffic={ambientTraffic} atmosphere={themeName==='light'&&!presenting?'daylight':atmosphere} />
                    <OrbitControls onStart={onManualCamera}
                      makeDefault
                      enableDamping
                      minZoom={MIN_ZOOM}
                      maxZoom={MAX_ZOOM}
                      maxPolarAngle={Math.PI*.45}
                      minPolarAngle={.1}
                      enablePan
                    />
                  </Suspense>
                </Canvas>
              </div>
              {/* host for the scene's HTML labels (see OpsHtml) */}
              <div
                ref={setHtmlHost}
                className="pointer-events-none absolute inset-0 isolate overflow-hidden"
              />
              {/* HUD layer remains inside the canvas viewport so its corners track the map at every size. */}
              {!presenting && <><OpsToolRail />
              <OpsInspector
                snapshot={view}
                onOpenInCommand={onOpenInCommand}
                onOverride={
                  onOverride
                    ? () => {
                        const sel = useOpsStore.getState().selection;
                        if (sel?.kind === 'incident') onOverride(sel.id);
                      }
                    : undefined
                }
              />
              <OpsLifecycleStepper snapshot={view} />
              <OpsResourcePanel snapshot={view} />
              <OpsMinimap snapshot={view} /></>}
            </div>
            <div className="city-credit twin-inline">
              <button onClick={()=>useOpsStore.getState().resetView()}>Citywide</button>
              <button onClick={()=>useOpsStore.setState({focusPoint:{x:-.68,z:.2},zoom:1250,zoneFocus:null,following:null})}>Central streets</button>
              <label className="scene-atmosphere"><span className="sr-only">City lighting</span>
                <select aria-label="City lighting" value={themeName==='light'&&!presenting?'daylight':atmosphere} onChange={event=>{
                  if(themeName==='light'&&!presenting)useOpsStore.getState().toggleTheme();
                  setAtmosphere(event.target.value as Atmosphere);
                }}>
                  <option value="daylight">Daylight</option><option value="dusk">Blue hour</option><option value="intelligence">Intelligence</option>
                </select></label>
              <select aria-label="Graphics quality" value={quality} onChange={e=>useOpsStore.setState({quality:e.target.value as typeof quality})}>
              <option value="low">Low</option><option value="medium">Medium</option><option value="high">High · shadows</option></select>
              <label><input type="checkbox" checked={ambientTraffic} onChange={event=>setAmbientTraffic(event.target.checked)}/> Illustrative traffic</label>
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors · ODbL</a>
              <span>Central footprints · estimated heights &amp; procedural scenery · illustrative effects</span>
              {view.state?.feed_mode!=='live' && <span>{view.state?.execution?.enabled?'Simulated positions · no GPS':'Missing positions estimated by zone'}</span>}
            </div>
          </>
        )}
      </div>
    </OpsErrorBoundary>
  );
}
