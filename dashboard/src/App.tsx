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
import { GovernanceCenter } from './components/GovernanceCenter';
import { DecisionFlow } from './components/DecisionFlow';
import { FlowDesignMockups } from './components/FlowDesignMockups';
import { WhatIfSandbox } from './components/WhatIfSandbox';
import { AlertTriangle, Brain, ShieldAlert, WifiOff, UserRoundCheck, ArrowRight, ClipboardCheck, Radio } from 'lucide-react';
import { api } from './services/api';
import { currentDecisions } from './lib/decisions';
import { filterOpenIncidents } from './lib/incidents';
import { LandingPage } from './landing/LandingPage';
import type { IncidentRecord } from './types/api';
import type { DashboardMode } from './types/dashboard';

const OpsView = lazy(() =>
  import('./components/ops/OpsView').then((m) => ({
    default: m.OpsView,
  })),
);

const ATTENTION_STATES = new Set(['HOLD_FOR_HUMAN', 'CONTENTION_ESCALATION', 'REJECTED_INPUT', 'MODEL_DEGRADED']);

function DashboardOverview({
  state,
  incidents,
  decisions,
  resources,
  isConnected,
  auditWriteFailed,
  onOpenIncident,
  onOpenCityOperations,
  onOpenTrustAudit,
}: {
  state: ReturnType<typeof useDashboardData>['state'];
  incidents: IncidentRecord[];
  decisions: ReturnType<typeof useDashboardData>['decisions'];
  resources: ReturnType<typeof useDashboardData>['resources'];
  isConnected: boolean;
  auditWriteFailed: boolean;
  onOpenIncident: (incidentId: string) => void;
  onOpenCityOperations: () => void;
  onOpenTrustAudit: () => void;
}) {
  const latestDecisions = currentDecisions(decisions);
  const openIncidents = filterOpenIncidents(incidents);
  const reviewDecisions = latestDecisions.filter((decision) => ATTENTION_STATES.has(decision.state));
  const reviewIds = new Set(reviewDecisions.map((decision) => decision.incident_id));
  const invalidIncidents = incidents.filter((incident) => incident.validation_status !== 'valid' && !reviewIds.has(incident.incident_id));
  const attentionCount = reviewDecisions.length + invalidIncidents.length + Number(auditWriteFailed);

  return <div className="dashboard-overview">
    <div className="overview-heading">
      <div><span className="section-kicker">CITY AT A GLANCE</span><h2>Operations overview</h2><p>Review city health and route incident work to the live operations workspace.</p></div>
      <button type="button" className="context-toggle-button overview-open-ops" onClick={onOpenCityOperations}>Open City Operations <ArrowRight size={15} /></button>
    </div>
    <KpiStrip state={state} incidents={incidents} decisions={decisions} resources={resources} isConnected={isConnected} />

    {(auditWriteFailed || (!isConnected && state !== null)) && <div className={`overview-system-alert ${auditWriteFailed ? 'critical' : 'warning'}`} role="status">
      {auditWriteFailed ? <ShieldAlert size={17} /> : <WifiOff size={17} />}
      <span><strong>{auditWriteFailed ? 'Audit log write failed' : 'Backend connection unavailable'}</strong><small>{auditWriteFailed ? 'The audit trail may be incomplete. Review Trust & Audit.' : 'City data may be out of date until the connection returns.'}</small></span>
    </div>}

    <div className="overview-panels">
      <section className="surface-panel overview-panel" aria-labelledby="overview-attention-heading">
        <div className="panel-heading"><div className="panel-title"><span className="panel-icon blue"><ClipboardCheck size={17} /></span><div><h3 id="overview-attention-heading">Needs attention</h3><p>Items that may need an operator</p></div></div><span className="count-badge">{attentionCount}</span></div>
        <div className="overview-list">
          {reviewDecisions.slice(0, 4).map((decision) => {
            const incident = incidents.find((item) => item.incident_id === decision.incident_id);
            const label = decision.state === 'HOLD_FOR_HUMAN' ? 'Human review required' : decision.state === 'CONTENTION_ESCALATION' ? 'Resource escalation' : decision.state === 'REJECTED_INPUT' ? 'Input rejected' : 'AI service degraded';
            return <button type="button" className="overview-row" key={decision.decision_id} onClick={() => onOpenIncident(decision.incident_id)}>
              <span className={`overview-severity ${decision.state === 'CONTENTION_ESCALATION' || decision.state === 'REJECTED_INPUT' ? 'critical' : 'warning'}`}><AlertTriangle size={15} /></span>
              <span className="overview-row-copy"><strong>{decision.incident_id} · {label}</strong><small>{incident ? `${incident.incident_type.replaceAll('_', ' ')} · ${incident.zone}` : 'Open incident details in City Operations'}</small></span>
              <ArrowRight size={15} />
            </button>;
          })}
          {invalidIncidents.slice(0, Math.max(0, 4 - reviewDecisions.length)).map((incident) => <button type="button" className="overview-row" key={incident.incident_id} onClick={() => onOpenIncident(incident.incident_id)}>
            <span className="overview-severity warning"><AlertTriangle size={15} /></span><span className="overview-row-copy"><strong>{incident.incident_id} · Validation needs review</strong><small>{incident.incident_type.replaceAll('_', ' ')} · {incident.zone}</small></span><ArrowRight size={15} />
          </button>)}
          {!attentionCount && <div className="overview-empty"><ClipboardCheck size={19} /><span>No recorded review or validation issues.</span></div>}
          {auditWriteFailed && <button type="button" className="overview-row" onClick={onOpenTrustAudit}><span className="overview-severity critical"><ShieldAlert size={15} /></span><span className="overview-row-copy"><strong>Audit log write failed</strong><small>Open Trust &amp; Audit to inspect the recorded status</small></span><ArrowRight size={15} /></button>}
        </div>
        <div className="overview-panel-footer"><button type="button" onClick={onOpenCityOperations}>Review incidents <ArrowRight size={14} /></button></div>
      </section>

      <section className="surface-panel overview-panel" aria-labelledby="overview-incidents-heading">
        <div className="panel-heading"><div className="panel-title"><span className="panel-icon cyan"><Radio size={17} /></span><div><h3 id="overview-incidents-heading">Active incidents</h3><p>A short summary from the current incident feed</p></div></div><span className="count-badge">{openIncidents.length}</span></div>
        {openIncidents.length ? <div className="overview-list">
          {[...openIncidents].reverse().slice(0, 4).map((incident) => {
            const decision = latestDecisions.find((item) => item.incident_id === incident.incident_id);
            const severity = decision?.priority ?? incident.severity_hint ?? 'Priority unavailable';
            return <button type="button" className="overview-row" key={incident.incident_id} onClick={() => onOpenIncident(incident.incident_id)}>
              <span className={`overview-priority priority-${String(severity).toLowerCase()}`} />
              <span className="overview-row-copy"><strong>{incident.incident_type.replaceAll('_', ' ')} · {incident.incident_id}</strong><small>{incident.zone} · {String(severity).replaceAll('_', ' ')} · {incident.lifecycle.replaceAll('_', ' ')}</small></span>
              <ArrowRight size={15} />
            </button>;
          })}
        </div> : <div className="overview-empty"><Radio size={19} /><span>{state ? 'No active incidents are currently recorded.' : 'Incident summaries will appear when city data loads.'}</span></div>}
        <div className="overview-panel-footer"><button type="button" onClick={onOpenCityOperations}>Open the incident queue <ArrowRight size={14} /></button></div>
      </section>
    </div>
  </div>;
}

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
    feeds,
    lastUpdatedAt,
    refresh,
  } = useDashboardData(1500);

  const [activeTab, setActiveTab] = useState<DashboardTab>(() => new URLSearchParams(window.location.search).get('mode') === 'presenter' ? 'flow' : 'command');
  const mode: DashboardMode = activeTab === 'flow' ? 'presenter' : 'operations';
  const [sidebarPinned, setSidebarPinned] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [trustAuditView, setTrustAuditView] = useState<'assurance' | 'history'>('assurance');
  const [isOverrideModalOpen, setIsOverrideModalOpen] = useState(false);
  const [playPauseError, setPlayPauseError] = useState<string | null>(null);

  const handleModeChange = (nextMode: DashboardMode) => {
    setActiveTab((tab) => nextMode === 'presenter' ? 'flow' : tab === 'flow' ? 'command' : tab);
    const url = new URL(window.location.href);
    if (nextMode === 'operations') url.searchParams.set('mode', 'operations');
    else url.searchParams.delete('mode');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  };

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

  const openIncidentInOperations = (incidentId: string) => {
    setSelectedIncidentId(incidentId);
    setActiveTab('operations');
  };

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
    <div className="app-frame min-h-screen bg-slate-950 text-slate-100 font-sans selection:bg-blue-500 selection:text-white" data-active-tab={activeTab}>
      <AppSidebar
        activeTab={activeTab}
        mode={mode}
        setActiveTab={setActiveTab}
        pinned={sidebarPinned}
        onTogglePinned={() => setSidebarPinned((value) => !value)}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />
      <div className="app-content">
      {/* Top Command Center Header */}
      {activeTab !== 'flow' && <Header
        state={state}
        isConnected={isConnected}
        isRefreshing={isRefreshing}
        activeTab={activeTab}
        onRefresh={refresh}
        onTogglePlayPause={handleTogglePlayPause}
        lastUpdatedAt={lastUpdatedAt}
        onMenuClick={() => setMobileNavOpen(true)}
        mode={mode}
        onModeChange={handleModeChange}
      />}

      {/* Connectivity Alert Banner */}
      {!isConnected && activeTab !== 'command' && activeTab !== 'flow' && (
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
      {playPauseError && activeTab !== 'flow' && (
        <div className="bg-amber-950/80 border-b border-amber-500/50 px-4 py-1.5 text-xs font-mono text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
          <span>
            <strong>SIM CONTROL:</strong> {playPauseError}
          </span>
        </div>
      )}

      {/* Audit Write Failed — append-only log rejected a write; trail may be incomplete */}
      {activeTab !== 'command' && activeTab !== 'flow' && isConnected && state?.audit_write_failed && (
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
      {activeTab !== 'command' && activeTab !== 'flow' && contentionCount > 0 && (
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
      {activeTab !== 'command' && activeTab !== 'flow' && badDataCount > 0 && (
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
      <main className={`app-main flex-1 w-full space-y-4 ${activeTab === 'flow' ? 'decision-flow-main' : 'p-4 md:p-6 2xl:px-10'}`}>
        {activeTab === 'flow' && <DecisionFlow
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
          onModeChange={handleModeChange}
          onOpenNavigation={() => setMobileNavOpen(true)}
        />}
        {activeTab === 'command' && (
          <DashboardOverview
            state={state}
            incidents={incidents}
            decisions={decisions}
            resources={resources}
            isConnected={isConnected}
            auditWriteFailed={state?.audit_write_failed ?? false}
            onOpenIncident={openIncidentInOperations}
            onOpenCityOperations={() => setActiveTab('operations')}
            onOpenTrustAudit={() => setActiveTab('audit')}
          />
        )}

        {activeTab === 'whatif' && (
          <WhatIfSandbox latestDecision={selectedDecision} decisions={decisions} resources={resources} />
        )}

        {activeTab === 'operations' && (
          <div className="operations-workspace">
            <div className="operations-intro"><div><span className="section-kicker">LIVE CITY</span><h2>City Operations</h2><p>Select an incident from the map or list to see its response details.</p></div><span className={`connection-indicator ${isConnected ? 'online' : 'offline'}`}><i />{isConnected ? 'City feed connected' : 'City feed offline'}</span></div>
            <MapLayer
              incidents={incidents}
              decisions={decisions}
              resources={resources}
              selectedIncidentId={selectedIncidentId}
              onSelectIncident={setSelectedIncidentId}
              newIncidentIds={newIds.incidents}
              hasSnapshot={state !== null}
              showIncidentQueue
              showFleet
            />
            <section className="surface-panel operations-inspector"><div className="panel-heading"><div className="panel-title"><span className="panel-icon blue"><Brain size={17} /></span><div><h3>Incident details</h3><p>Recommendation, outcome and review status</p></div></div></div>{selectedIncident ? <div className="operations-detail-content"><div className="operations-summary-grid"><div><span>Incident</span><strong>{selectedIncident.incident_id} · {selectedIncident.incident_type.replaceAll('_', ' ')}</strong></div><div><span>Location</span><strong>{selectedIncident.zone} sector</strong></div><div><span>Severity / status</span><strong>{selectedIncident.severity_hint ?? selectedDecision?.priority ?? 'Not available'} · {selectedIncident.lifecycle.replaceAll('_', ' ')}</strong></div><div><span>Resources assigned</span><strong>{selectedIncident.assigned_resource_ids.length ? selectedIncident.assigned_resource_ids.join(', ') : 'None recorded'}</strong></div><div><span>AI recommendation</span><strong>{selectedDecision?.laya?.recommended_resource_type?.replaceAll('_', ' ') ?? (selectedDecision?.recommended_resources.length ? selectedDecision.recommended_resources.map((item) => item.replaceAll('_', ' ')).join(', ') : 'Not available')}</strong></div><div><span>Recorded outcome / confidence</span><strong>{selectedDecision ? `${selectedDecision.state.replaceAll('_', ' ')} · ${selectedDecision.overall_confidence != null ? `${Math.round(selectedDecision.overall_confidence * 100)}%` : 'confidence unavailable'}` : 'No decision recorded'}</strong></div><div className="wide"><span>Why this outcome</span><strong>{selectedDecision?.reasons[0] ?? 'No explanation was included in the current record.'}</strong></div><div><span>Human review</span><strong>{selectedDecision?.state === 'HOLD_FOR_HUMAN' ? 'Required' : selectedDecision?.state === 'CONTENTION_ESCALATION' ? 'Escalated' : selectedDecision?.override ? 'Override recorded' : 'Not indicated by this record'}</strong></div></div>{selectedDecision && <button className="context-toggle-button operations-override" type="button" onClick={() => setIsOverrideModalOpen(true)}><UserRoundCheck size={15} />Open review / override options</button>}<details className="operations-technical"><summary>Advanced Technical Details</summary><IncidentInspector incident={selectedIncident} decision={selectedDecision} resources={resources} auditEntries={auditEntries} onOpenOverrideModal={() => setIsOverrideModalOpen(true)} /></details></div> : <div className="decision-empty"><strong>Select an incident</strong><span>Choose a marker or incident from the list to see its response.</span></div>}</section>
            <details className="operations-tools"><summary>Simulation, runtime and reporting controls</summary>
              <SimulationControls running={state?.running ?? false} sessionSeed={state?.session_seed ?? 42} scenarioSeed={state?.scenario_seed ?? 7} incidentCount={state?.incident_count ?? 0} decisionCount={state?.decision_count ?? 0} onRefresh={refresh} layaMode={state?.laya_mode ?? 'mock'} visionMode={state?.vision_mode ?? 'mock'} layaStatus={state?.last_laya_status} visionStatus={latestVisionStatus} isLive={state?.feed_mode === 'live'} isRefreshing={isRefreshing} />
              <details className="policy-settings-details"><summary>Advanced policy settings</summary><PolicySandbox position={state?.policy_position ?? 'RESPONSE_TIME'} objectiveWeights={state?.objective_weights} onRefresh={refresh} /></details>
            </details>
            <details className="operations-tools"><summary>External context feeds</summary><p className="context-feed-note">External feeds provide city-wide context. The current API does not link them directly to this incident.</p><ContextStrip feeds={feeds} /></details>
          </div>
        )}

        {activeTab === 'audit' && (
          <div className="trust-audit-page">
            <div className="trust-audit-switch" role="tablist" aria-label="Trust and audit views">
              <button type="button" role="tab" aria-selected={trustAuditView === 'assurance'} className={trustAuditView === 'assurance' ? 'active' : ''} onClick={() => setTrustAuditView('assurance')}>Trust &amp; governance</button>
              <button type="button" role="tab" aria-selected={trustAuditView === 'history'} className={trustAuditView === 'history' ? 'active' : ''} onClick={() => setTrustAuditView('history')}>Audit history</button>
            </div>
            {trustAuditView === 'assurance' ? <GovernanceCenter incidents={incidents} decisions={decisions} resources={resources} auditEntries={auditEntries} selectedIncidentId={selectedIncidentId} onSelectIncident={setSelectedIncidentId} onOpenOverride={(incidentId) => { setSelectedIncidentId(incidentId); setIsOverrideModalOpen(true); }} /> : <AuditTrail entries={auditEntries} newIds={newIds} />}
          </div>
        )}

        {activeTab === 'cityops' && (
          <Suspense
            fallback={
              <div className="h-[calc(100vh-11rem)] min-h-[420px] flex items-center justify-center font-mono text-xs text-slate-500 tracking-widest">
                LOADING CITY OPS…
              </div>
            }
          >
            <div className="cityops-page-viewport">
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
      {activeTab !== 'flow' && <footer className="border-t border-slate-900 bg-slate-950/90 px-4 md:px-6 2xl:px-10 py-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-mono text-slate-600">
        <span>ADIP v0.1.0</span>
        <span>PORT 8200</span>
        {state && (
          <span>
            Seeds S:{state.session_seed} / R:{state.scenario_seed}
          </span>
        )}
        <span className="ml-auto">JevCity Command Center</span>
      </footer>}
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
