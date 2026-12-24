import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ShieldAlert, WifiOff } from 'lucide-react';
import { AppSidebar } from './components/AppSidebar';
import { AuditTrail } from './components/AuditTrail';
import { CityDashboard } from './components/CityDashboard';
import { CityOperations, type SideView } from './components/CityOperations';
import { DecisionFlow } from './components/DecisionFlow';
import { EventRail } from './components/EventRail';
import { FlowDesignMockups } from './components/FlowDesignMockups';
import { GovernanceCenter } from './components/GovernanceCenter';
import { GuidedCity } from './components/GuidedCity';
import { Header } from './components/Header';
import { OverrideModal } from './components/OverrideModal';
import type { MapPoint } from './components/PeshawarMap';
import { ReportDialog } from './components/ReportDialog';
import { ResolveIncidentModal } from './components/ResolveIncidentModal';
import { SettingsPage } from './components/SettingsPage';
import { ToastBanner } from './components/ToastBanner';
import { JourneyContext, useJourneys } from './components/ops/journeys';
import { entityPos } from './components/ops/opsData';
import { useOpsStore } from './components/ops/opsStore';
import { useActionToast } from './hooks/useActionToast';
import { useDashboardData } from './hooks/useDashboardData';
import { useDismissOpenMenus } from './hooks/useDismissOpenMenus';
import { LandingPage } from './landing/LandingPage';
import { NO_FILTERS, buildCases, type CaseFilters } from './lib/cases';
import { overrideBlock } from './lib/overrideTarget';
import { formatResolveSuccess } from './lib/resolveIncident';
import { readTab, tabUrl, type DashboardTab } from './lib/views';
import { api } from './services/api';
import type { DecisionRecord, OverrideType } from './types/api';
import './workspace.css';
import './workspace-premium.css';
import './command-center.css';
import './product.css';

const OpsView = lazy(() =>
  import('./components/ops/OpsView').then((m) => ({
    default: m.OpsView,
  })),
);

/** Pages that need their full width start with the sidebar as a rail. */
const isWide = (tab: DashboardTab) => tab === 'flow' || tab === 'cityops';

function DashboardApp() {
  const {
    state,
    incidents,
    decisions,
    resources,
    auditEntries,
    selectedIncidentId,
    setSelectedIncidentId,
    selectReportedIncident,
    readIncident,
    stopReading,
    selectedIncident,
    selectedDecision,
    isConnected,
    lastError,
    isRefreshing,
    newIds,
    feeds,
    lastUpdatedAt,
    refresh,
  } = useDashboardData(1500);

  const [activeTab, setActiveTab] = useState<DashboardTab>(() => readTab(window.location.search));
  const [pins, setPins] = useState({ normal: true, wide: false });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [trustAuditView, setTrustAuditView] = useState<'assurance' | 'history'>('assurance');
  // The hook always keeps one incident selected, so an open case needs its own state.
  const [caseId, setCaseId] = useState<string | null>(null);
  const [filters, setFilters] = useState<CaseFilters>(NO_FILTERS);
  const [side, setSide] = useState<SideView>('incidents');
  const [showCityTools, setShowCityTools] = useState(false);
  const [picked, setPicked] = useState<MapPoint | null>(null);
  // While a place is chosen on the map the report form is hidden, not discarded.
  const [report, setReport] = useState<'closed' | 'open' | 'placing'>('closed');
  // The form keeps the decision it was opened for. The selected incident can change by itself.
  const [override, setOverride] = useState<{ decision: DecisionRecord; type?: OverrideType } | null>(null);
  const [resolveTargetId, setResolveTargetId] = useState<string | null>(null);
  const [playPauseError, setPlayPauseError] = useState<string | null>(null);
  const { message: toast, show: showToast, dismiss: dismissToast } = useActionToast(8000);
  useDismissOpenMenus();

  const go = (tab: DashboardTab) => {
    if (tab === activeTab) return;
    setActiveTab(tab);
    window.history.pushState({}, '', tabUrl(window.location.href, tab));
  };
  useEffect(() => {
    const onBack = () => setActiveTab(readTab(window.location.search));
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, []);
  // The Presenter follows the current incident, so it does not keep a closed one that was being read.
  useEffect(() => {
    if (activeTab === 'flow') stopReading();
  }, [activeTab, stopReading]);

  // Close a dialog when its record leaves the snapshot (e.g. after a reset). Derived during
  // render instead of in an effect to avoid cascading renders. The override form stays open and
  // says why it cannot be signed, because it can hold a reason that the operator typed.
  const resolveTarget = resolveTargetId
    ? (incidents.find((incident) => incident.incident_id === resolveTargetId) ?? null)
    : null;
  if (resolveTargetId && !resolveTarget) setResolveTargetId(null);

  // Memoize snapshot so the City Ops scene doesn't re-derive every poll
  const snapshot = useMemo(
    () => ({ state, incidents, decisions, resources, auditEntries }),
    [state, incidents, decisions, resources, auditEntries],
  );
  const cases = useMemo(
    () => buildCases(incidents, decisions, resources, state?.execution),
    [incidents, decisions, resources, state?.execution],
  );

  const spatial = activeTab !== 'history' && activeTab !== 'audit';
  const travel = useJourneys(snapshot, spatial || !!state?.execution?.enabled, isConnected);

  const selectIncident = (id: string) => {
    setSelectedIncidentId(id);
    useOpsStore.getState().select({ kind: 'incident', id });
    const incident = incidents.find((item) => item.incident_id === id);
    if (incident && (state?.feed_mode !== 'live' || (incident.lat != null && incident.lon != null))) {
      const focusPoint = entityPos(incident.lat, incident.lon, incident.zone, id);
      useOpsStore.setState({ focusPoint, zoom: 2200, zoneFocus: null, following: null });
    }
  };
  const openCase = (id: string | null) => {
    setCaseId(id);
    if (!id) {
      if (useOpsStore.getState().selection?.kind === 'incident') useOpsStore.getState().select(null);
      return;
    }
    selectIncident(id);
    if (activeTab !== 'operations' && activeTab !== 'cityops') go('operations');
  };
  /** Selects an incident on the record pages and keeps it there, also after it has closed. */
  const openRecord = (id: string) => {
    selectIncident(id);
    readIncident(id);
  };
  const openOverride = (id: string, type?: OverrideType) => {
    const decision = cases.find((item) => item.incident.incident_id === id)?.decision;
    if (!decision) return;
    // A signature can close the incident. On a record page its record must then stay in view.
    if (spatial) selectIncident(id);
    else openRecord(id);
    setOverride({ decision, type });
  };

  useEffect(() => {
    const store = useOpsStore.getState();
    if (store.selection?.kind === 'resource' && !resources.some((r) => r.resource_id === store.selection?.id)) store.select(null);
    if (!incidents.length && store.selection?.kind === 'incident') store.resetView();
    if (store.selection?.kind === 'incident' && !incidents.some((i) => i.incident_id === store.selection?.id)) store.select(null);
  }, [incidents, resources]);
  // The 3D scene selects through the ops store. Keep it and the open case on the same incident.
  useEffect(() => {
    if (activeTab === 'flow') return;
    const store = useOpsStore.getState();
    if (caseId && store.selection?.kind !== 'resource' && store.selection?.id !== caseId) store.select({ kind: 'incident', id: caseId });
    return useOpsStore.subscribe((next, prev) => {
      if (next.selection === prev.selection) return;
      if (next.selection?.kind === 'incident') {
        if (next.selection.id !== selectedIncidentId) setSelectedIncidentId(next.selection.id);
        setCaseId(next.selection.id);
      }
      // Deselecting in the scene closes the case. A case that has just been reported and is not in
      // the snapshot yet stays open.
      if (!next.selection && prev.selection?.kind === 'incident' && prev.selection.id === caseId && incidents.some((i) => i.incident_id === caseId)) setCaseId(null);
      if (next.selection?.kind === 'resource') {
        const incidentId = resources.find((unit) => unit.resource_id === next.selection?.id)?.assigned_incident_id;
        if (incidentId && incidentId !== selectedIncidentId) setSelectedIncidentId(incidentId);
      }
    });
  }, [activeTab, caseId, selectedIncidentId, setSelectedIncidentId, incidents, resources]);

  const latestVisionStatus = incidents.findLast((incident) => incident.vision)?.vision?.facts.status ?? null;

  const handleTogglePlayPause = async () => {
    if (!state) return;
    setPlayPauseError(null);
    try {
      if (state.running) {
        await api.pauseSimulation();
      } else {
        await api.resumeSimulation();
      }
      refresh();
    } catch (err) {
      setPlayPauseError(err instanceof Error ? err.message : String(err));
    }
  };

  const presenter = activeTab === 'flow';
  const wide = isWide(activeTab) ? 'wide' : 'normal';

  return (
    <div className="app-frame min-h-screen bg-slate-950 text-slate-100 font-sans selection:bg-blue-500 selection:text-white" data-active-tab={activeTab}>
      <AppSidebar
        activeTab={activeTab}
        setActiveTab={go}
        waiting={cases.filter((item) => item.needsPerson).length}
        pinned={pins[wide]}
        onTogglePinned={() => setPins({ ...pins, [wide]: !pins[wide] })}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />
      <div className="app-content">
        {!presenter && (
          <Header
            state={state}
            isConnected={isConnected}
            isRefreshing={isRefreshing}
            activeTab={activeTab}
            onRefresh={refresh}
            onTogglePlayPause={handleTogglePlayPause}
            lastUpdatedAt={lastUpdatedAt}
            onMenuClick={() => setMobileNavOpen(true)}
          />
        )}

        {!presenter && !isConnected && (
          <div className="app-banner is-bad" role="alert">
            <WifiOff size={16} aria-hidden />
            <span>
              <strong>BACKEND UNREACHABLE:</strong> The figures below are the last ones received. Check that the JevCity
              backend is running. {lastError && `(${lastError})`}
            </span>
          </div>
        )}
        {!presenter && playPauseError && (
          <div className="app-banner" role="alert">
            <AlertTriangle size={16} aria-hidden />
            <span>
              <strong>SIM CONTROL:</strong> {playPauseError}
            </span>
          </div>
        )}
        {!presenter && isConnected && state?.audit_write_failed && (
          <div className="app-banner is-bad" role="alert">
            <ShieldAlert size={16} aria-hidden />
            <span>
              <strong>AUDIT WRITE FAILED:</strong> The audit log rejected a write, so the trail may be incomplete. Check
              the disk permissions and the audit path.
            </span>
          </div>
        )}

        <JourneyContext.Provider value={travel}>
          <main id="app-main" tabIndex={-1} className={`app-main flex-1 w-full focus:outline-none ${presenter ? 'decision-flow-main' : ''}`}>
            {activeTab === 'dashboard' && (
              <CityDashboard
                cases={cases}
                snapshot={snapshot}
                feeds={feeds}
                isConnected={isConnected}
                onShow={(next, view = 'incidents') => {
                  setFilters(next);
                  setSide(view);
                  setCaseId(null);
                  useOpsStore.getState().select(null);
                  go('operations');
                }}
                onOpenCase={openCase}
                onGo={go}
              />
            )}

            {(activeTab === 'operations' || activeTab === 'cityops') && (
              <CityOperations
                cases={cases}
                snapshot={snapshot}
                city={
                  activeTab === 'cityops' ? (
                    <Suspense fallback={<p className="soft">Loading 3D city…</p>}>
                      <OpsView
                        presenting={!showCityTools}
                        snapshot={snapshot}
                        isConnected={isConnected}
                        onOverride={openOverride}
                        onOpenInCommand={(kind, id) => {
                          if (kind === 'incident') openCase(id);
                          go('operations');
                        }}
                      />
                    </Suspense>
                  ) : undefined
                }
                cityTools={showCityTools}
                onToggleCityTools={() => setShowCityTools(!showCityTools)}
                filters={filters}
                onFilters={setFilters}
                side={side}
                onSide={setSide}
                caseId={caseId}
                onOpenCase={openCase}
                newIncidentIds={newIds.incidents}
                point={picked}
                onPick={(point) => {
                  setPicked(point);
                  setReport('open');
                }}
                placing={report === 'placing'}
                onReport={() => setReport('open')}
                onMapView={go}
                onOverride={openOverride}
                onCloseIncident={setResolveTargetId}
                onOpenRecord={(id) => {
                  openRecord(id);
                  go('history');
                }}
              />
            )}

            {presenter && (
              <GuidedCity
                snapshot={snapshot}
                selected={selectedIncidentId}
                select={selectIncident}
                onReported={selectReportedIncident}
                onReset={() => {
                  setPicked(null);
                  setCaseId(null);
                }}
                connected={isConnected}
                refresh={refresh}
                exit={() => go('operations')}
                menu={() => setMobileNavOpen(true)}
              >
                <DecisionFlow
                  decisions={decisions}
                  state={state}
                  incidents={incidents}
                  resources={resources}
                  auditEntries={auditEntries}
                  selectedIncident={selectedIncident}
                  selectedDecision={selectedDecision}
                  selectedIncidentId={selectedIncidentId}
                  setSelectedIncidentId={setSelectedIncidentId}
                  isConnected={isConnected}
                  lastUpdatedAt={lastUpdatedAt}
                  onModeChange={(mode) => go(mode === 'presenter' ? 'flow' : 'operations')}
                  onOpenNavigation={() => setMobileNavOpen(true)}
                />
              </GuidedCity>
            )}

            {activeTab === 'history' && (
              <div className="trust-audit-page">
                <EventRail snapshot={snapshot} selected={selectedIncidentId} onSelect={openRecord} />
                <GovernanceCenter
                  key="history"
                  initialSection="explorer"
                  incidents={incidents}
                  decisions={decisions}
                  resources={resources}
                  auditEntries={auditEntries}
                  selectedIncidentId={selectedIncidentId}
                  onSelectIncident={openRecord}
                  onOpenOverride={openOverride}
                />
              </div>
            )}

            {activeTab === 'audit' && (
              <div className="trust-audit-page">
                <div className="trust-audit-switch" role="tablist" aria-label="Trust and audit views">
                  <button type="button" role="tab" aria-selected={trustAuditView === 'assurance'} className={trustAuditView === 'assurance' ? 'active' : ''} onClick={() => setTrustAuditView('assurance')}>
                    Trust &amp; governance
                  </button>
                  <button type="button" role="tab" aria-selected={trustAuditView === 'history'} className={trustAuditView === 'history' ? 'active' : ''} onClick={() => setTrustAuditView('history')}>
                    Audit history
                  </button>
                </div>
                {trustAuditView === 'assurance' ? (
                  <GovernanceCenter
                    key="audit"
                    initialSection="overview"
                    incidents={incidents}
                    decisions={decisions}
                    resources={resources}
                    auditEntries={auditEntries}
                    selectedIncidentId={selectedIncidentId}
                    onSelectIncident={openRecord}
                    onOpenOverride={openOverride}
                  />
                ) : (
                  <AuditTrail entries={auditEntries} newIds={newIds} />
                )}
              </div>
            )}

            {activeTab === 'settings' && (
              <SettingsPage
                state={state}
                feeds={feeds}
                visionStatus={latestVisionStatus}
                isConnected={isConnected}
                isRefreshing={isRefreshing}
                refresh={refresh}
                onReset={() => {
                  setPicked(null);
                  setCaseId(null);
                  useOpsStore.getState().select(null);
                  useOpsStore.getState().resetView();
                }}
              />
            )}
          </main>
        </JourneyContext.Provider>

        {report !== 'closed' && (
          <ReportDialog
            open={report === 'open'}
            point={picked}
            travelOn={state?.execution?.enabled ?? false}
            onChoosePoint={() => {
              setReport('placing');
              go('operations');
            }}
            onClearPoint={() => setPicked(null)}
            onClose={() => {
              setReport('closed');
              setPicked(null);
            }}
            onReported={(id, decisionId) => {
              setReport('closed');
              setPicked(null);
              setSide('incidents');
              setCaseId(id);
              selectReportedIncident(id, decisionId);
              showToast(`Report sent. ${id} is open.`);
              refresh();
            }}
          />
        )}

        <OverrideModal
          decision={override?.decision ?? null}
          initialType={override?.type}
          blocked={override && overrideBlock(override.decision, incidents, decisions)}
          onClose={() => setOverride(null)}
          onSuccess={refresh}
        />

        {resolveTarget && (
          <ResolveIncidentModal
            key={resolveTarget.incident_id}
            incident={resolveTarget}
            onClose={() => setResolveTargetId(null)}
            onResolved={(result) => {
              showToast(formatResolveSuccess(result));
              refresh();
            }}
          />
        )}

        {toast && (
          <div className="fixed bottom-4 right-4 z-[60] w-[min(28rem,calc(100vw-2rem))] rounded-lg bg-slate-950">
            <ToastBanner message={toast} onDismiss={dismissToast} />
          </div>
        )}

        {(activeTab === 'history' || activeTab === 'audit' || activeTab === 'settings') && (
          <footer className="app-footer">
            <span>ADIP v0.1.0</span>
            <span>{window.location.host}</span>
            {state && (
              <span>
                Seeds S:{state.session_seed} / R:{state.scenario_seed}
              </span>
            )}
          </footer>
        )}
      </div>
    </div>
  );
}

/** Keep the existing dashboard mounted for all established application paths. */
export function App() {
  if (window.location.pathname === '/') return <LandingPage />;
  if (window.location.pathname === '/dashboard' && new URLSearchParams(window.location.search).has('mockups')) return <FlowDesignMockups />;
  return <DashboardApp />;
}

export default App;
