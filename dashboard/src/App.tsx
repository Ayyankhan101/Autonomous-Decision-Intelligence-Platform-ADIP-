import { Suspense, lazy, useState, useMemo } from 'react';
import { useDashboardData } from './hooks/useDashboardData';
import { Header } from './components/Header';
import { AppSidebar, type DashboardTab } from './components/AppSidebar';
import { KpiStrip } from './components/KpiStrip';
import { ContextStrip } from './components/ContextStrip';
import { MapLayer } from './components/MapLayer';
import { IncidentInspector } from './components/IncidentInspector';
import { SimulationControls } from './components/SimulationControls';
import { PolicySandbox } from './components/PolicySandbox';
import { OverrideModal } from './components/OverrideModal';
import { AuditTrail } from './components/AuditTrail';
import { WhatIfSandbox } from './components/WhatIfSandbox';
import { AlertTriangle, Brain, ShieldAlert, WifiOff } from 'lucide-react';
import { api } from './services/api';
import { currentDecisions } from './lib/decisions';
import { LandingPage } from './landing/LandingPage';

const OpsView = lazy(() =>
  import('./components/ops/OpsView').then((m) => ({
    default: m.OpsView,
  })),
);

function DashboardApp() {
  const {
    state,
    incidents,
    decisions,
    resources,
    auditEntries,
    selectedIncidentId,
    setSelectedIncidentId,
    selectedIncident,
    selectedDecision,
    isConnected,
    lastError,
    isRefreshing,
    newIds,
    latencySeries,
    lastUpdatedAt,
    feeds,
    refresh,
  } = useDashboardData(1500);

  const [activeTab, setActiveTab] = useState<DashboardTab>('command');
  const [sidebarPinned, setSidebarPinned] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isOverrideModalOpen, setIsOverrideModalOpen] = useState(false);
  const [playPauseError, setPlayPauseError] = useState<string | null>(null);

  // Close override modal when selected decision disappears (e.g. after reset)
  // Derived during render instead of effect to avoid cascading renders
  if (!selectedDecision && isOverrideModalOpen) {
    setIsOverrideModalOpen(false);
  }

  // Memoize snapshot so the City Ops scene doesn't re-derive every poll
  const snapshot = useMemo(
    () => ({ state, incidents, decisions, resources, auditEntries }),
    [state, incidents, decisions, resources, auditEntries],
  );

  // banners reflect the CURRENT decision per incident (an override supersedes it)
  const current = currentDecisions(decisions);
  const contentionCount = current.filter((d) => d.state === 'CONTENTION_ESCALATION').length;
  const badDataCount = new Set(
    [
      ...incidents.filter((i) => i.validation_status === 'hard_rejected').map((i) => i.incident_id),
      ...current.filter((d) => d.state === 'REJECTED_INPUT').map((d) => d.incident_id),
    ],
  ).size;
  const latestVisionStatus = [...incidents].reverse().find((incident) => incident.vision)?.vision?.facts.status ?? null;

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

  return (
    <div className="app-frame min-h-screen bg-slate-950 text-slate-100 font-sans selection:bg-blue-500 selection:text-white">
      <AppSidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        pinned={sidebarPinned}
        onTogglePinned={() => setSidebarPinned((value) => !value)}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />
      <div className="app-content">
      {/* Top Command Center Header */}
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

      {/* Connectivity Alert Banner */}
      {!isConnected && (
        <div className="bg-red-950/90 border-b border-red-500/50 px-4 py-2 text-xs font-mono text-red-200 flex items-center justify-between shadow-lg">
          <div className="flex items-center gap-2">
            <WifiOff className="w-4 h-4 text-red-400 animate-pulse" />
            <span>
              <strong>BACKEND UNREACHABLE:</strong> Failed to connect to JevCity API.
              Ensure the backend server is running.
            </span>
          </div>
          {lastError && <span className="text-[10px] text-red-400">({lastError})</span>}
        </div>
      )}

      {/* Play/pause error feedback */}
      {playPauseError && (
        <div className="bg-amber-950/80 border-b border-amber-500/50 px-4 py-1.5 text-xs font-mono text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
          <span>
            <strong>SIM CONTROL:</strong> {playPauseError}
          </span>
        </div>
      )}

      {/* Audit Write Failed — append-only log rejected a write; trail may be incomplete */}
      {isConnected && state?.audit_write_failed && (
        <div className="bg-red-950/90 border-b border-red-500/50 px-4 py-2 text-xs font-mono text-red-200 flex items-center gap-2 shadow-lg">
          <ShieldAlert className="w-4 h-4 text-red-400 animate-pulse" />
          <span>
            <strong>AUDIT WRITE FAILED:</strong> the append-only audit log rejected a
            write — decisions are live but the trail may be incomplete. Check disk
            permissions and audit path.
          </span>
        </div>
      )}

      {/* Contention Alert */}
      {contentionCount > 0 && (
        <div className="bg-amber-950/80 border-b border-amber-500/50 px-4 py-1.5 text-xs font-mono text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
          <span>
            <strong>CONTENTION ALERT:</strong> {contentionCount} incident
            {contentionCount === 1 ? '' : 's'} escalated to CONTENTION_ESCALATION — resource pool
            exhausted.
          </span>
        </div>
      )}

      {/* Bad-Data Hold */}
      {badDataCount > 0 && (
        <div className="bg-rose-950/80 border-b border-rose-500/50 px-4 py-1.5 text-xs font-mono text-rose-200 flex items-center gap-2">
          <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
          <span>
            <strong>BAD-DATA HOLD:</strong> {badDataCount} incident
            {badDataCount === 1 ? '' : 's'} hard-rejected by ingestion validation — held for
            human review, never acted on silently.
          </span>
        </div>
      )}

      {/* Main Content Area */}
      <main className="app-main flex-1 p-4 md:p-6 2xl:px-10 w-full space-y-4">
        {activeTab === 'command' && (
          <div className="space-y-4">
            {/* Live KPI strip — real telemetry from the polled feed */}
            <KpiStrip
              state={state}
              incidents={incidents}
              decisions={decisions}
              resources={resources}
              latencySeries={latencySeries}
            />

            {/* Live feed context strip (weather / GDACS / ReliefWeb) — renders only in live mode */}
            <ContextStrip feeds={feeds} />

            {/* Top: Map Layer & Resource Deployment Grid */}
            <MapLayer
              incidents={incidents}
              decisions={decisions}
              resources={resources}
              selectedIncidentId={selectedIncidentId}
              onSelectIncident={(id) => setSelectedIncidentId(id)}
              newIncidentIds={newIds.incidents}
              hasSnapshot={state !== null}
            />

            <section className="surface-panel decision-activity">
              <div className="panel-heading">
                <div className="panel-title"><span className="panel-icon blue"><Brain size={17} /></span><div><h3>AI Decision Activity</h3><p>Recent decisions from the live decision record</p></div></div>
                <span className="panel-count">{decisions.length} records</span>
              </div>
              {decisions.length === 0 ? (
                <div className="decision-empty"><Brain size={22} /><strong>{state ? 'No decisions recorded yet' : 'Waiting for operational data'}</strong><span>{state ? 'AI-generated decisions will appear here as incidents are processed.' : 'Decision records will appear here when the backend snapshot arrives.'}</span></div>
              ) : (
                <div className="decision-list">
                  {[...decisions].reverse().slice(0, 6).map((decision) => {
                    const statusLabel = decision.state === 'HOLD_FOR_HUMAN' ? 'REVIEW' : decision.state === 'CONTENTION_ESCALATION' ? 'ESCALATE' : decision.state === 'AUTO_APPROVED' ? 'AUTO_DECIDE' : decision.state.replaceAll('_', ' ');
                    const assigned = decision.assigned_resource_ids.map((id) => resources.find((resource) => resource.resource_id === id)?.resource_id ?? id);
                    return <details className="decision-details" key={decision.decision_id}>
                      <summary className="decision-row" onClick={() => setSelectedIncidentId(decision.incident_id)}>
                        <span className={`decision-state ${decision.state === 'AUTO_APPROVED' ? 'auto' : decision.state === 'HOLD_FOR_HUMAN' ? 'review' : decision.state === 'CONTENTION_ESCALATION' ? 'escalated' : ''}`}>{statusLabel}</span>
                        <span className="decision-main"><strong>{decision.incident_id}</strong><small>{decision.priority} priority · {decision.recommended_resources.length ? decision.recommended_resources.map((resource) => resource.replaceAll('_', ' ')).join(', ') : 'No resource recommendation'}</small></span>
                        {decision.overall_confidence != null && <span className="decision-confidence">{Math.round(decision.overall_confidence * 100)}% confidence</span>}
                        <time>{new Date(decision.decision_time_simulated).toLocaleTimeString('en-GB', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' })} UTC</time>
                      </summary>
                      <div className="decision-expanded"><span>Decision: {decision.decision_id}</span><span>Assigned: {assigned.length ? assigned.join(', ') : 'N/A'}</span><span>Review state: {statusLabel}</span></div>
                    </details>;
                  })}
                </div>
              )}
            </section>

            {/* Bottom: Split Pane (Incident Inspection on left, Simulation Controls on right) */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2">
                <IncidentInspector
                  incident={selectedIncident}
                  decision={selectedDecision}
                  resources={resources}
                  auditEntries={auditEntries}
                  onOpenOverrideModal={() => setIsOverrideModalOpen(true)}
                />
              </div>

              <div className="lg:col-span-1 space-y-4">
                <SimulationControls
                  running={state?.running ?? false}
                  sessionSeed={state?.session_seed ?? 42}
                  scenarioSeed={state?.scenario_seed ?? 7}
                  incidentCount={state?.incident_count ?? 0}
                  decisionCount={state?.decision_count ?? 0}
                  onRefresh={refresh}
                  layaMode={state?.laya_mode ?? 'mock'}
                  visionMode={state?.vision_mode ?? 'mock'}
                  layaStatus={state?.last_laya_status}
                  visionStatus={latestVisionStatus}
                  isLive={state?.feed_mode === 'live'}
                />

                <PolicySandbox
                  position={state?.policy_position ?? 'RESPONSE_TIME'}
                  objectiveWeights={state?.objective_weights}
                  onRefresh={refresh}
                />
              </div>
            </div>
          </div>
        )}

        {activeTab === 'whatif' && (
          <WhatIfSandbox latestDecision={selectedDecision} />
        )}

        {activeTab === 'audit' && (
          <>
            <AuditTrail entries={auditEntries} newIds={newIds} />
          </>
        )}

        {activeTab === 'cityops' && (
          <Suspense
            fallback={
              <div className="h-[calc(100vh-11rem)] min-h-[420px] flex items-center justify-center font-mono text-xs text-slate-500 tracking-widest">
                LOADING CITY OPS…
              </div>
            }
          >
            <div className="h-[calc(100vh-11rem)] min-h-[520px]">
              <OpsView
                snapshot={snapshot}
                isConnected={isConnected}
                onOverride={(incidentId) => {
                  // single, contract-correct override flow lives in OverrideModal
                  setSelectedIncidentId(incidentId);
                  setIsOverrideModalOpen(true);
                }}
                onOpenInCommand={(kind, id) => {
                  if (kind === 'incident') setSelectedIncidentId(id);
                  setActiveTab('command');
                }}
              />
            </div>
          </Suspense>
        )}
      </main>

      {/* Human Override Modal */}
      {selectedDecision && (
        <OverrideModal
          decision={selectedDecision}
          isOpen={isOverrideModalOpen}
          onClose={() => setIsOverrideModalOpen(false)}
          onSuccess={() => {
            refresh();
          }}
        />
      )}

      {/* Status bar — build/runtime meta, dim by design */}
      <footer className="border-t border-slate-900 bg-slate-950/90 px-4 md:px-6 2xl:px-10 py-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-mono text-slate-600">
        <span>ADIP v0.1.0</span>
        <span>PORT 8200</span>
        {state && (
          <span>
            Seeds S:{state.session_seed} / R:{state.scenario_seed}
          </span>
        )}
        <span className="ml-auto">JevCity Command Center</span>
      </footer>
      </div>
    </div>
  );
}

/** Keep the existing dashboard mounted for all established application paths. */
export function App() {
  if (window.location.pathname === '/') return <LandingPage />;
  return <DashboardApp />;
}

export default App;
