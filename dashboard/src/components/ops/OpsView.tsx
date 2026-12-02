/**
 * City Ops view shell: orthographic Canvas + all HUD cards.
 * Data flow: effective snapshot = DEMO_SNAPSHOT when offline (amber banner,
 * never presented as telemetry) else the polled App bundle. Replay overrides
 * the view (not the store): view = replayT!=null ? replayBundle(eff, T) : eff.
 * Desktop-first: < md shows a notice card but keeps rendering.
 */
import { Component, Suspense, useMemo, type ReactNode } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OpsSnapshot } from './opsData';
import { DEMO_SNAPSHOT } from './opsData';
import { useOpsStore } from './opsStore';
import { OpsScene } from './OpsScene';
import { replayBundle } from './opsReplay';
import { OpsTopBar } from './OpsTopBar';
import { OpsKpiCards } from './OpsKpiCards';
import { OpsInspector } from './OpsInspector';
import { OpsToolRail } from './OpsToolRail';
import { OpsLifecycleStepper } from './OpsLifecycleStepper';
import { OpsResourcePanel } from './OpsResourcePanel';
import { OpsMinimap } from './OpsMinimap';
import { OpsReplayBar } from './OpsReplayBar';
import { OpsOverrideSheet, type OverrideDraft } from './OpsOverrideSheet';
import { THEMES } from './opsTheme';

const OverrideSheet = OpsOverrideSheet;

export interface OpsViewProps {
  snapshot: OpsSnapshot | null;
  isConnected: boolean;
  onOverrideSubmit?: (draft: OverrideDraft) => Promise<void> | void;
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

export function OpsView({ snapshot, isConnected, onOverrideSubmit, onOpenInCommand }: OpsViewProps) {
  const themeName = useOpsStore((s) => s.themeName);
  const replayT = useOpsStore((s) => s.replayT);
  const overrideOpen = useOpsStore((s) => s.overrideOpen);
  const cls = THEMES[themeName].cls;

  // effective snapshot = DEMO_SNAPSHOT when offline or nothing has ever been
  // polled (App passes an empty bundle while unreachable) — amber banner labels it
  const nothingPolled =
    !snapshot.incidents.length && !snapshot.decisions.length && !snapshot.resources.length;
  const effective = !isConnected && nothingPolled ? DEMO_SNAPSHOT : snapshot;
  const offline = effective === DEMO_SNAPSHOT;

  const view: OpsSnapshot | null = useMemo(
    () => (replayT != null && effective ? replayBundle(effective, replayT) : effective),
    [effective, replayT],
  );

  return (
    <OpsErrorBoundary>
      <div className={`relative h-full min-h-[480px] w-full overflow-hidden rounded-lg ${cls.page}`} data-testid="ops-view-root">
        {/* offline banner — honest label, no fake green */}
        {offline && (
          <div
            data-testid="ops-demo-banner"
            className="absolute left-1/2 top-3 z-30 -translate-x-1/2 rounded border border-amber-400 bg-amber-100 px-3 py-1.5 font-mono text-[11px] uppercase tracking-widest text-amber-800 shadow dark:bg-amber-500/20 dark:text-amber-200 dark:border-amber-500/60"
          >
            ⚠ OFFLINE — SHOWING SEEDED DEMO DATA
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
            <div id="ops-viewport" className="absolute inset-0">
              <Canvas
                orthographic
                shadows={themeName === 'light'}
                gl={{ preserveDrawingBuffer: true, antialias: true }}
                dpr={[1, 1.75]}
                camera={{ position: [30, 30, 30], zoom: 56, near: -100, far: 400 }}
              >
                <Suspense fallback={null}>
                  <OpsScene snapshot={view} />
                  <OrbitControls
                    makeDefault
                    enableDamping
                    minZoom={8}
                    maxZoom={200}
                    enablePan
                  />
                </Suspense>
              </Canvas>
            </div>

            {/* HUD layer */}
            <OpsTopBar
              snapshot={view}
              offline={offline}
              onOpenInCommand={onOpenInCommand}
            />
            <OpsKpiCards snapshot={view} isReplay={replayT != null} offline={offline} />
            <OpsToolRail />
            <OpsInspector
              snapshot={view}
              onOpenInCommand={onOpenInCommand}
              onOverride={() => useOpsStore.getState().setOverrideOpen(true)}
            />
            <OpsLifecycleStepper snapshot={view} />
            <OpsResourcePanel snapshot={view} />
            <OpsMinimap snapshot={view} />
            {replayT != null && <OpsReplayBar snapshot={effective as OpsSnapshot} />}
            {overrideOpen && (
              <OverrideSheet
                snapshot={effective as OpsSnapshot}
                onSubmit={onOverrideSubmit}
                onClose={() => useOpsStore.getState().setOverrideOpen(false)}
              />
            )}
            <small className="absolute right-2 bottom-1 z-10 font-mono text-[8px] text-slate-400">
              OpenStreetMap © OpenStreetMap contributors (ODbL)
            </small>
          </>
        )}
      </div>
    </OpsErrorBoundary>
  );
}
