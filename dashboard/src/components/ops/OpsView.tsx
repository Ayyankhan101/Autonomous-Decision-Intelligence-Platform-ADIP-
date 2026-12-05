/**
 * City Ops view shell: orthographic Canvas + HUD cards. Read-mostly 3D view of
 * the polled App bundle; actions (override) are delegated to the Command tab's
 * single, contract-correct OverrideModal via `onOverride`.
 * While the API is unreachable the last polled data stays on screen under an
 * amber STALE banner (never shown as live). Desktop-first.
 */
import { Component, Suspense, type ReactNode } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OpsSnapshot } from './opsData';
import { useOpsStore, MIN_ZOOM, MAX_ZOOM } from './opsStore';
import { OpsScene } from './OpsScene';
import { OpsTopBar } from './OpsTopBar';
import { OpsKpiCards } from './OpsKpiCards';
import { OpsInspector } from './OpsInspector';
import { OpsToolRail } from './OpsToolRail';
import { OpsLifecycleStepper } from './OpsLifecycleStepper';
import { OpsResourcePanel } from './OpsResourcePanel';
import { OpsMinimap } from './OpsMinimap';
import { THEMES } from './opsTheme';

export interface OpsViewProps {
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
            <div className="font-mono text-sm uppercase tracking-widest">CITY OPS RENDERER CRASHED</div>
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

export function OpsView({ snapshot, isConnected, onOverride, onOpenInCommand }: OpsViewProps) {
  const themeName = useOpsStore((s) => s.themeName);
  const setHtmlHost = useOpsStore((s) => s.setHtmlHost); // stable action: ref is attached once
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
            <OpsTopBar snapshot={view} live={isConnected} />
            <OpsKpiCards snapshot={view} live={isConnected} />
            <div id="ops-viewport" className="relative min-h-0 w-full flex-1 overflow-hidden">
              <div className="absolute inset-0">
                <Canvas
                  orthographic
                  shadows
                  gl={{ antialias: true }}
                  dpr={[1, 1.75]}
                  camera={{ position: [28, 38, 30], zoom: 56, near: -100, far: 400 }}
                >
                  <Suspense fallback={null}>
                    <OpsScene snapshot={view} />
                    <OrbitControls
                      makeDefault
                      enableDamping
                      minZoom={MIN_ZOOM}
                      maxZoom={MAX_ZOOM}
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
              <OpsToolRail />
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
              <OpsMinimap snapshot={view} />
              <small className="pointer-events-none absolute bottom-1 right-2 z-10 font-mono text-[8px] text-slate-400">
                OpenStreetMap © OpenStreetMap contributors (ODbL)
              </small>
            </div>
          </>
        )}
      </div>
    </OpsErrorBoundary>
  );
}
