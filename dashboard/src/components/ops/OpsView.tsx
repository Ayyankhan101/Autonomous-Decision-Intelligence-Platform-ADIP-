/**
 * City Ops view shell: the daytime 3D city (`../city`) with the HUD cards that City tools switches on.
 * Read-mostly view of the polled App bundle; actions (override) are delegated to the Command tab's
 * single, contract-correct OverrideModal via `onOverride`.
 * While the API is unreachable the last polled data stays on screen under an amber banner (never
 * shown as live). Desktop-first.
 */
import { Component, Fragment, type ReactNode } from 'react';
import { CityView } from '../city/CityView';
import { noteParts } from '../city/note';
import { useTheme } from '../../lib/theme';
import { readTab, tabUrl } from '../../lib/views';
import type { OpsSnapshot } from './opsData';
import { useOpsStore } from './opsStore';
import { OpsTopBar } from './OpsTopBar';
import { OpsKpiCards } from './OpsKpiCards';
import { OpsInspector } from './OpsInspector';
import { OpsLifecycleStepper } from './OpsLifecycleStepper';
import { OpsResourcePanel } from './OpsResourcePanel';
import { OpsMinimap } from './OpsMinimap';
import { THEMES } from './opsTheme';

export interface OpsViewProps {
  presenting?:boolean;
  onManualCamera?:()=>void;
  snapshot: OpsSnapshot | null;
  isConnected: boolean;
  /** open the shared override modal for this incident's latest decision */
  onOverride?: (incidentId: string) => void;
  onOpenInCommand?: (kind: 'incident' | 'resource', id: string) => void;
  /** The open case of City Operations. When given it is the selected incident, whatever the store says. */
  caseId?: string | null;
  /** The zone filter of City Operations. A zone other than 'all' draws only its incidents. */
  zone?: string | null;
}

/** The 2D map is the page `operations`. Only the 3D City page can switch to it from in here. */
const onCityPage = () => readTab(window.location.search) === 'cityops';
function showTwoD() {
  window.history.pushState({}, '', tabUrl(window.location.href, 'operations'));
  window.dispatchEvent(new PopStateEvent('popstate'));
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
            role="alert"
            className="max-w-md rounded-lg border border-rose-400 bg-rose-50 p-6 text-center text-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
          >
            <div className="text-sm font-semibold">The 3D city is not available</div>
            <p className="mt-2 text-xs">
              {this.state.error.message || 'Something went wrong while drawing it.'} The rest of the app is not affected.
              {onCityPage() ? ' Use the 2D map to continue.' : ' Choose 2D above to continue.'}
            </p>
            <div className="mt-3 flex justify-center gap-2">
              {onCityPage() && (
                <button type="button" className="btn primary" onClick={showTwoD}>
                  Use the 2D map
                </button>
              )}
              <button type="button" className="btn" onClick={() => this.setState({ error: null })}>
                Try again
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function OpsView({ presenting,onManualCamera,snapshot, isConnected, onOverride, onOpenInCommand, caseId, zone }: OpsViewProps) {
  const themeName = useTheme();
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
            role="status"
            className="absolute left-1/2 top-3 z-30 -translate-x-1/2 rounded border border-amber-500 bg-amber-100 px-3 py-1.5 text-xs font-semibold text-amber-900 shadow max-[720px]:top-[60px]"
          >
            Connection lost. Showing the last data.
          </div>
        )}
        {!view && (
          <div className="flex h-full items-center justify-center" data-testid="ops-awaiting">
            <div className={`rounded-lg border ${cls.card} px-6 py-4 text-sm ${cls.subtext}`}>
              Waiting for data from the server.
            </div>
          </div>
        )}

        {view && (
          <>
            {!presenting && <><OpsTopBar snapshot={view} live={isConnected} />
            <OpsKpiCards snapshot={view} live={isConnected} /></>}
            <div id="ops-viewport" className="relative min-h-0 w-full flex-1 overflow-hidden">
              <CityView snapshot={view} onManualCamera={onManualCamera} caseId={caseId} zone={zone} />
              {/* HUD layer remains inside the viewport so its corners track the scene at every size. */}
              {!presenting && <>
              <OpsInspector
                snapshot={view}
                onOpenInCommand={onOpenInCommand}
                onOverride={
                  onOverride
                    ? () => {
                        const sel = useOpsStore.getState().selection;
                        if (sel?.kind !== 'incident') return;
                        // The form lives outside the full screen element: leave full screen so it can be seen.
                        const left = document.fullscreenElement ? document.exitFullscreen().catch(() => {}) : Promise.resolve();
                        void left.then(() => onOverride(sel.id));
                      }
                    : undefined
                }
              />
              <OpsLifecycleStepper snapshot={view} />
              <OpsResourcePanel snapshot={view} />
              <OpsMinimap snapshot={view} /></>}
            </div>
            <p className="city-note" data-testid="ops-note">
              {noteParts(view.state?.feed_mode === 'live').map((part, i) => (
                <Fragment key={i}>
                  {part.href ? (
                    <a href={part.href} target="_blank" rel="noreferrer">
                      {part.text}
                    </a>
                  ) : (
                    part.text
                  )}
                </Fragment>
              ))}
            </p>
          </>
        )}
      </div>
    </OpsErrorBoundary>
  );
}
