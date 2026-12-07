import { Suspense, lazy, useState, useMemo, useEffect, useRef } from 'react';
import { useDashboardData } from './hooks/useDashboardData';
import { Header } from './components/Header';
import { AppSidebar, type DashboardTab } from './components/AppSidebar';
import { KpiStrip } from './components/KpiStrip';
import { FleetPool } from './components/FleetPool';
import { ContextStrip } from './components/ContextStrip';
import { MapLayer } from './components/MapLayer';
import { IncidentInspector } from './components/IncidentInspector';
import { SimulationControls } from './components/SimulationControls';
import { PolicySandbox } from './components/PolicySandbox';
import { OverrideModal } from './components/OverrideModal';
import { AuditTrail } from './components/AuditTrail';
import { GovernanceCenter } from './components/GovernanceCenter';
import { WhatIfSandbox } from './components/WhatIfSandbox';
import { AlertTriangle, Brain, ChevronDown, PanelRightClose, PanelRightOpen, ShieldAlert, WifiOff, UserRoundCheck } from 'lucide-react';
import { api } from './services/api';
import { currentDecisions } from './lib/decisions';
import { LandingPage } from './landing/LandingPage';
import type { Resource, ResourceType } from './types/api';

const FLEET_CATEGORIES: { type: ResourceType; label: string }[] = [
  { type: 'ambulance', label: 'Ambulance' },
  { type: 'fire_truck', label: 'Fire Truck' },
  { type: 'police_unit', label: 'Police Unit' },
  { type: 'flood_response_unit', label: 'Flood Response' },
  { type: 'traffic_management_unit', label: 'Traffic Units' },
];

function FleetReadiness({ resources }: { resources: Resource[] }) {
  return <div className="fleet-readiness-list">
    {FLEET_CATEGORIES.map(({ type, label }) => {
      const units = resources.filter((resource) => resource.type === type);
      const available = units.filter((resource) => resource.status === 'available').length;
      const percent = units.length ? Math.round((available / units.length) * 100) : 0;
      return <div className="fleet-readiness-row" key={type}>
        <div><span>{label}</span><strong>{available}<small> / {units.length} · {percent}%</small></strong></div>
        <div className="fleet-readiness-meter" role="progressbar" aria-label={`${label} availability`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></div>
      </div>;
    })}
  </div>;
}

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
    lastUpdatedAt,
    feeds,
    refresh,
  } = useDashboardData(1500);

  const [activeTab, setActiveTab] = useState<DashboardTab>('command');
  const [sidebarPinned, setSidebarPinned] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [contextSidebarCollapsed, setContextSidebarCollapsed] = useState(false);
  const [trustAuditView, setTrustAuditView] = useState<'assurance' | 'history'>('assurance');
  const [isOverrideModalOpen, setIsOverrideModalOpen] = useState(false);
  const [playPauseError, setPlayPauseError] = useState<string | null>(null);
  const inspectorDetailsRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (selectedIncidentId && inspectorDetailsRef.current) inspectorDetailsRef.current.open = true;
  }, [selectedIncidentId]);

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
    <div className="app-frame min-h-screen bg-slate-950 text-slate-100 font-sans selection:bg-blue-500 selection:text-white" data-active-tab={activeTab}>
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
      {!isConnected && activeTab !== 'command' && (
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
      {activeTab !== 'command' && isConnected && state?.audit_write_failed && (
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
      {activeTab !== 'command' && contentionCount > 0 && (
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
      {activeTab !== 'command' && badDataCount > 0 && (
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
          <div className="command-dashboard">
            <div className="context-toolbar">
              <span>City at a glance</span>
              <button type="button" className="context-toggle-button" onClick={() => setContextSidebarCollapsed((collapsed) => !collapsed)} aria-expanded={!contextSidebarCollapsed} aria-controls="command-context-sidebar">
                {contextSidebarCollapsed ? <PanelRightOpen size={16} /> : <PanelRightClose size={16} />}
                {contextSidebarCollapsed ? 'Open context panel' : 'Collapse context panel'}
              </button>
            </div>
            <KpiStrip state={state} incidents={incidents} decisions={decisions} resources={resources} isConnected={isConnected} />
            <div className={`command-layout ${contextSidebarCollapsed ? 'context-collapsed' : ''}`}>
              <section className="command-main-column" aria-label="City operations dashboard">
                <MapLayer
                  incidents={incidents}
                  decisions={decisions}
                  resources={resources}
                  selectedIncidentId={selectedIncidentId}
                  onSelectIncident={setSelectedIncidentId}
                  newIncidentIds={newIds.incidents}
                  hasSnapshot={state !== null}
                  showIncidentQueue={false}
                  showFleet={false}
                />
                <section className="surface-panel decision-activity">
                  <div className="panel-heading">
                    <div className="panel-title"><span className="panel-icon blue"><Brain size={17} /></span><div><h3>Recent AI decisions</h3><p>Recommendations and the recorded outcome</p></div></div>
                    <span className="panel-count">{decisions.length} decisions</span>
                  </div>
                  {decisions.length === 0 ? (
                    <div className="decision-empty"><Brain size={22} /><strong>{state ? 'No decisions recorded yet' : 'Waiting for operational data'}</strong><span>{state ? 'AI-generated decisions will appear here as incidents are processed.' : 'Decision records will appear here when the backend snapshot arrives.'}</span></div>
                  ) : (
                    <div className="simple-decision-list">{[...decisions].reverse().slice(0, 5).map((decision) => {
                      const statusLabel = decision.state === 'HOLD_FOR_HUMAN' ? 'Needs review' : decision.state === 'CONTENTION_ESCALATION' ? 'Escalated' : decision.state === 'AUTO_APPROVED' ? 'Automatically approved' : decision.state.replaceAll('_', ' ').toLowerCase();
                      const assigned = decision.assigned_resource_ids.map((id) => resources.find((resource) => resource.resource_id === id)?.resource_id ?? id);
                      return <article className="simple-decision-item" key={decision.decision_id}>
                        <div className="simple-decision-copy"><strong>{decision.incident_id}</strong><span>{decision.priority} priority · {decision.recommended_resources.length ? decision.recommended_resources.map((resource) => resource.replaceAll('_', ' ')).join(', ') : 'No resource recommendation recorded'}</span><small>{statusLabel} · {decision.overall_confidence != null ? `${Math.round(decision.overall_confidence * 100)}% confidence` : 'Confidence not available'}</small></div>
                        <button type="button" className="simple-decision-view" onClick={() => setSelectedIncidentId(decision.incident_id)}>View details</button>
                        <details className="simple-decision-details"><summary>Why this outcome?</summary><p>{decision.reasons.length ? decision.reasons.join(' · ') : 'No explanation was included in this decision record.'}</p><div><span>LAYA suggestion: {decision.laya?.suggested_priority ?? 'Not available'}</span><span>Recorded outcome: {statusLabel}</span><span>Assigned resources: {assigned.length ? assigned.join(', ') : 'None recorded'}</span></div><small>LAYA provides a recommendation; the recorded decision state is the system outcome.</small></details>
                      </article>;
                    })}</div>
                  )}
                </section>
                <FleetPool resources={resources} />
              </section>

              <aside id="command-context-sidebar" className={`context-sidebar ${contextSidebarCollapsed ? 'is-collapsed' : ''}`} aria-label="Contextual operations panel" aria-hidden={contextSidebarCollapsed}>
                <section className="context-section system-status-section">
                  <div className="context-section-heading"><div><span className="section-kicker">OPERATIONS</span><h2>System Status</h2></div></div>
                  <div className="system-status-grid">
                    <div className={`system-status-item ${isConnected ? 'status-good' : 'status-critical'}`}><span>Backend</span><strong>{isConnected ? 'Connected' : 'Offline'}</strong></div>
                    <div className={`system-status-item ${state?.last_laya_status === 'ok' ? 'status-good' : state?.last_laya_status === 'error' || state?.last_laya_status === 'unavailable' || state?.last_laya_status === 'invalid_response' ? 'status-critical' : state?.last_laya_status ? 'status-warning' : ''}`}><span>AI engine</span><strong>{state ? `${state.laya_mode} · ${state.last_laya_status ?? 'N/A'}` : 'N/A'}</strong></div>
                    <div className={`system-status-item ${latestVisionStatus === 'ok' ? 'status-good' : latestVisionStatus === 'unavailable' || latestVisionStatus === 'invalid_response' ? 'status-critical' : latestVisionStatus ? 'status-warning' : ''}`}><span>Vision engine</span><strong>{state?.vision_mode ? `${state.vision_mode} · ${latestVisionStatus ?? 'N/A'}` : 'N/A'}</strong></div>
                    <div className={`system-status-item ${state?.running ? 'status-good' : ''}`}><span>Simulation</span><strong>{state ? state.running ? 'Running' : 'Paused' : 'N/A'}</strong></div>
                  </div>
                </section>

                <section className="context-section alerts-section">
                  <div className="context-section-heading"><div><span className="section-kicker">LIVE OPERATIONS</span><h2>Active Incidents</h2></div><span className={`connection-indicator ${isConnected ? 'online' : 'offline'}`}><i />{isConnected ? 'Connected' : 'Offline'}</span></div>
                  {(!isConnected || (state?.audit_write_failed ?? false) || contentionCount > 0 || badDataCount > 0) && <div className="context-alert-list">
                    {!isConnected && <div className="context-alert critical"><WifiOff size={15} /><span><strong>Backend unreachable</strong><small>{lastError ?? 'API connection is unavailable'}</small></span></div>}
                    {state?.audit_write_failed && <div className="context-alert critical"><ShieldAlert size={15} /><span><strong>Audit write failed</strong><small>Current trail may be incomplete</small></span></div>}
                    {contentionCount > 0 && <div className="context-alert warning"><AlertTriangle size={15} /><span><strong>{contentionCount} contention escalation{contentionCount === 1 ? '' : 's'}</strong><small>Resource pool exhausted</small></span></div>}
                    {badDataCount > 0 && <div className="context-alert warning"><ShieldAlert size={15} /><span><strong>{badDataCount} data-quality hold{badDataCount === 1 ? '' : 's'}</strong><small>Held for human review</small></span></div>}
                  </div>}
                  <div className="context-attention-block">
                    <div className="context-subheading"><strong>Attention required</strong><span>{current.filter((decision) => ['HOLD_FOR_HUMAN', 'CONTENTION_ESCALATION', 'REJECTED_INPUT', 'MODEL_DEGRADED'].includes(decision.state)).length + incidents.filter((incident) => incident.validation_status !== 'valid').length}</span></div>
                    {current.filter((decision) => ['HOLD_FOR_HUMAN', 'CONTENTION_ESCALATION', 'REJECTED_INPUT', 'MODEL_DEGRADED'].includes(decision.state)).slice(0, 5).map((decision) => <button key={`attention-${decision.decision_id}`} type="button" className="attention-incident" onClick={() => setSelectedIncidentId(decision.incident_id)}><UserRoundCheck size={14} /><span><strong>{decision.incident_id}</strong><small>{decision.state === 'HOLD_FOR_HUMAN' ? 'Human review needed' : decision.state.replaceAll('_', ' ').toLowerCase()}</small></span></button>)}
                    {incidents.filter((incident) => incident.validation_status !== 'valid' && !current.some((decision) => decision.incident_id === incident.incident_id && ['HOLD_FOR_HUMAN', 'CONTENTION_ESCALATION', 'REJECTED_INPUT', 'MODEL_DEGRADED'].includes(decision.state))).slice(0, 5).map((incident) => <button key={`attention-${incident.incident_id}`} type="button" className="attention-incident" onClick={() => setSelectedIncidentId(incident.incident_id)}><AlertTriangle size={14} /><span><strong>{incident.incident_id}</strong><small>{incident.validation_status.replaceAll('_', ' ')} · inspect before response</small></span></button>)}
                    {!current.some((decision) => ['HOLD_FOR_HUMAN', 'CONTENTION_ESCALATION', 'REJECTED_INPUT', 'MODEL_DEGRADED'].includes(decision.state)) && incidents.every((incident) => incident.validation_status === 'valid') && <small className="attention-clear">No recorded human-review or validation issues.</small>}
                  </div>
                  <div className="context-incident-list">
                    <div className="context-subheading"><strong>Incident queue</strong><span>{incidents.length}</span></div>
                    {incidents.length ? incidents.map((incident) => {
                      const incidentDecision = current.find((decision) => decision.incident_id === incident.incident_id);
                      const confidence = incidentDecision?.overall_confidence;
                      const decisionStatus = incidentDecision?.state.replaceAll('_', ' ') ?? incident.lifecycle.replaceAll('_', ' ');
                      const priority = incidentDecision?.priority ?? incident.severity_hint ?? 'N/A';
                      const priorityTone = priority === 'CRITICAL' || priority === 'severe' ? 'critical' : priority === 'HIGH' ? 'high' : priority === 'MEDIUM' || priority === 'moderate' ? 'moderate' : priority === 'LOW' || priority === 'minor' ? 'low' : 'unknown';
                      const reportedAt = new Date(incident.first_seen_simulated);
                      const reportedLabel = Number.isNaN(reportedAt.getTime()) ? 'Reported time unavailable' : `${reportedAt.toLocaleString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} UTC`;
                      return <button type="button" key={incident.incident_id} aria-pressed={selectedIncidentId === incident.incident_id} aria-label={`View details for ${incident.incident_id}, ${incident.incident_type.replaceAll('_', ' ')}`} className={`context-incident ${selectedIncidentId === incident.incident_id ? 'selected' : ''}`} onClick={() => setSelectedIncidentId(incident.incident_id)}>
                      <span className={`incident-priority priority-${incident.severity_hint?.toLowerCase() ?? 'unknown'}`} />
                      <span className="context-incident-copy"><strong>{incident.incident_id} <i className={`queue-priority priority-tone-${priorityTone}`}>{priority}</i></strong><small>{incident.incident_type.replaceAll('_', ' ')} · {incident.zone}</small><small>{decisionStatus} · {confidence != null ? `${Math.round(confidence * 100)}% confidence` : 'Confidence not available'}</small><small>{reportedLabel} · {incident.report_count} report{incident.report_count === 1 ? '' : 's'}</small></span><span className="context-incident-action">View details</span>
                    </button>;
                    }) : <div className="context-empty">{state ? 'No active incident notifications.' : 'Waiting for the incident feed.'}</div>}
                  </div>
                  <details className="context-feed-details"><summary>External context feeds</summary><ContextStrip feeds={feeds} /></details>
                </section>

                <section className="context-section fleet-context-section">
                  <details className="context-disclosure"><summary><span><span className="section-kicker">RESOURCE READINESS</span><strong>Fleet availability</strong></span><span className="context-section-meta">{resources.filter((resource) => resource.status === 'available').length} available · {resources.length} total</span></summary><FleetReadiness resources={resources} /></details>
                </section>

                <section className="context-section inspector-context">
                  <div className="context-section-heading"><div><span className="section-kicker">DECISION TRACE</span><h2>Selected Incident</h2></div></div>
                  {selectedIncident ? <div className="selected-incident-summary">
                    <div className="selected-incident-title"><strong>{selectedIncident.incident_id}</strong><span>{(selectedIncident.severity_hint ?? selectedDecision?.priority ?? 'N/A').toString().replaceAll('_', ' ')}</span></div>
                    <p>{selectedIncident.incident_type.replaceAll('_', ' ')} · {selectedIncident.zone} · {selectedIncident.lifecycle.replaceAll('_', ' ')}</p>
                    <div className="selected-decision-grid">
                      <div><span>AI recommendation</span><strong>{selectedDecision?.laya?.recommended_resource_type?.replaceAll('_', ' ') ?? (selectedDecision?.recommended_resources.length ? selectedDecision.recommended_resources.map((item) => item.replaceAll('_', ' ')).join(', ') : 'Not available')}</strong></div>
                      <div><span>Confidence</span><strong>{selectedDecision?.overall_confidence != null ? `${(selectedDecision.overall_confidence * 100).toFixed(1)}%` : 'N/A'}</strong></div>
                      <div><span>Deterministic policy</span><strong>{selectedDecision ? `${selectedDecision.policy_id} · ${selectedDecision.priority} · ${selectedDecision.state.replaceAll('_', ' ')}` : 'N/A'}</strong></div>
                      <div><span>Human review</span><strong>{selectedDecision?.state === 'HOLD_FOR_HUMAN' ? 'Required' : selectedDecision?.state === 'CONTENTION_ESCALATION' ? 'Escalated' : selectedDecision?.override ? 'Override recorded' : selectedDecision?.state === 'AUTO_APPROVED' ? 'Automatic approval recorded' : 'Not indicated by this record'}</strong></div>
                    </div>
                    {selectedDecision && <div className="selected-decision-reason"><span>Why this outcome</span><p>{selectedDecision.reasons[0] ?? 'No explanation was included in this decision record.'}</p></div>}
                  </div> : <div className="context-empty selected-empty">Select an incident from the map or queue to view its response details.</div>}
                  <details ref={inspectorDetailsRef} className="full-decision-trace">
                    <summary><span>Advanced Technical Details</span><ChevronDown size={14} /></summary>
                    <IncidentInspector incident={selectedIncident} decision={selectedDecision} resources={resources} auditEntries={auditEntries} onOpenOverrideModal={() => setIsOverrideModalOpen(true)} />
                  </details>
                </section>

                <section className="context-section controls-context">
                  <details className="context-disclosure"><summary><span><span className="section-kicker">TOOLS</span><strong>Controls &amp; reporting</strong></span><ChevronDown size={15} /></summary>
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
                      isRefreshing={isRefreshing}
                    />
                    <details className="policy-settings-details"><summary>Advanced policy settings</summary><PolicySandbox position={state?.policy_position ?? 'RESPONSE_TIME'} objectiveWeights={state?.objective_weights} onRefresh={refresh} /></details>
                  </details>
                </section>
              </aside>
            </div>
          </div>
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
            <details className="operations-tools"><summary>Simulation controls and incident reporting</summary><SimulationControls running={state?.running ?? false} sessionSeed={state?.session_seed ?? 42} scenarioSeed={state?.scenario_seed ?? 7} incidentCount={state?.incident_count ?? 0} decisionCount={state?.decision_count ?? 0} onRefresh={refresh} layaMode={state?.laya_mode ?? 'mock'} visionMode={state?.vision_mode ?? 'mock'} layaStatus={state?.last_laya_status} visionStatus={latestVisionStatus} isLive={state?.feed_mode === 'live'} isRefreshing={isRefreshing} /></details>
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
