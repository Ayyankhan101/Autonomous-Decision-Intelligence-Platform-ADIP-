import { Fragment, Suspense, lazy, useState, useMemo, useEffect } from 'react';
import { useDashboardData } from './hooks/useDashboardData';
import { FleetRoster, IncidentRegister, ResponseSteps, OperationsNav, ZoneChart, type OperationsView } from './components/OperationsViews';
import { IncidentSymbol } from './components/ResponseVehicle';
import './operations.css';
import './dispatch.css';
import { Header } from './components/Header';
import { AppSidebar } from './components/AppSidebar';
import type { DashboardTab } from './components/navigation';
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
import { DecisionFlow } from './components/DecisionFlow';
import { FlowDesignMockups } from './components/FlowDesignMockups';
import { WhatIfSandbox } from './components/WhatIfSandbox';
import { AlertTriangle, ArrowDownUp, Brain, ChevronDown, CircleHelp, MapPin, Search, SlidersHorizontal, SquarePen, PanelLeftClose, PanelLeftOpen, ShieldAlert, WifiOff } from 'lucide-react';
import { api } from './services/api';
import { latestDecisionByIncident } from './lib/decisions';
import { filterOpenIncidents } from './lib/incidents';
import { LandingPage } from './landing/LandingPage';
import type { Resource, ResourceType } from './types/api';
import type { DashboardMode } from './types/dashboard';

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

const GUIDE_STEPS: { title: string; instruction: string; why: string; tab: DashboardTab; target: string }[] = [
  { title: 'Check the system', instruction: 'Open Operations. Check that Backend says Connected, and look at the feed and AI modes.', why: 'Mock feeds and mock LayA advice are demonstrations; the trained severity model and policy still execute.', tab: 'command', target: '.system-status-section' },
  { title: 'Get an incident', instruction: 'For a rehearsal, use Start Simulation (or Resume Simulation), then Report Test Incident, choose a type and zone, and submit. In live feed mode, inspect an existing report instead.', why: 'A test report is synthetic. A quiet live feed is valid; never invent a live event.', tab: 'command', target: '.controls-context' },
  { title: 'Choose an incident', instruction: 'Select an incident in Open incidents or click its map marker. Check the reported time, source and validation.', why: 'The selected incident determines which backend decision and resource records are displayed.', tab: 'command', target: '.alerts-section' },
  { title: 'Follow the decision', instruction: 'Open the decision walkthrough. Select your incident and click Next stage through detection, validation, AI advice, policy, response and audit.', why: 'LayA suggests; deterministic safety policy decides. A human-review outcome is valid and must not be bypassed.', tab: 'flow', target: '.flow-current-incident' },
  { title: 'See the resource and route', instruction: 'Return to Operations. Select the same active incident. Look at the assigned units and the road-route panel on the map; use Refresh routes if needed.', why: 'A road preview requires an assigned unit and an approved routing provider. The shortest estimated time among returned alternatives is not live traffic or GPS.', tab: 'command', target: '.map-canvas' },
  { title: 'Verify the decision record', instruction: 'Open Audit & Verification and click Verify chain. Inspect the recorded decision and its reasons.', why: 'The audit verifies recorded integrity, not real-world accuracy or a successful dispatch.', tab: 'audit', target: '' },
];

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

  const [activeTab, setActiveTab] = useState<DashboardTab>(() =>
    new URLSearchParams(window.location.search).get('mode') === 'presenter' ? 'flow' : 'command',
  );
  const mode: DashboardMode = activeTab === 'flow' ? 'presenter' : 'operations';
  const handleModeChange = (nextMode: DashboardMode) => {
    if (nextMode === 'operations') setGuideOpen(false);
    setActiveTab((currentTab) => nextMode === 'presenter' ? 'flow' : currentTab === 'flow' ? 'command' : currentTab);
    const url = new URL(window.location.href);
    if (nextMode === mode) return;
    if (nextMode === 'operations') setView('Dispatch');
    url.searchParams.set('mode', nextMode);
    window.history.pushState({}, '', url);
  };
  const [contextSidebarCollapsed, setContextSidebarCollapsed] = useState(false);
  const [view, setView] = useState<OperationsView>('Dispatch');
  const [query, setQuery] = useState('');
  const [newestFirst, setNewestFirst] = useState(false);
  const [queueFilter, setQueueFilter] = useState('All');
  const [guideOpen, setGuideOpen] = useState(activeTab === 'flow');
  const [guideStep, setGuideStep] = useState(0);
  const [guideTarget, setGuideTarget] = useState<string | null>(null);
  useEffect(() => {
    const restoreMode = () => {
      const presenter = new URLSearchParams(window.location.search).get('mode') === 'presenter';
      setActiveTab(presenter ? 'flow' : 'command');
      setView('Dispatch');
      setGuideOpen(false);
    };
    window.addEventListener('popstate', restoreMode);
    return () => window.removeEventListener('popstate', restoreMode);
  }, []);
  const guide = GUIDE_STEPS[guideStep];
  useEffect(() => {
    if (!guideTarget) return;
    const frame = window.requestAnimationFrame(() => {
      document.querySelector(guideTarget)?.scrollIntoView({ block: 'nearest' });
      setGuideTarget(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [guideTarget, activeTab, view, contextSidebarCollapsed]);
  const showGuideLocation = () => {
    handleModeChange(guide.tab === 'flow' ? 'presenter' : 'operations');
    setGuideOpen(true);
    setActiveTab(guide.tab);
    if (guide.tab === 'command') {
      setView('Dispatch');
      setContextSidebarCollapsed(false);
    }
    setGuideTarget(guide.target || null);
  };
  const inspectIncident = (id: string) => {
    setSelectedIncidentId(id);
    setView('Dispatch');
    setQuery('');
    setQueueFilter('All');
    setContextSidebarCollapsed(false);
  };
  const [sidebarPinned, setSidebarPinned] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [expandedDecisionId, setExpandedDecisionId] = useState<string | null>(null);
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
  const byIncident = latestDecisionByIncident(decisions);
  const current = [...byIncident.values()];
  const openIncidents = filterOpenIncidents(incidents);
  const searchTerm = query.trim().toLowerCase();
  const visibleIncidents = openIncidents.filter(incident => {
    const decision = byIncident.get(incident.incident_id);
    if (queueFilter === 'Review' && decision?.state !== 'HOLD_FOR_HUMAN') return false;
    if (queueFilter === 'Assigned' && !incident.assigned_resource_ids.length) return false;
    return [incident.incident_id, incident.zone, incident.incident_type.replaceAll('_', ' '), ...incident.assigned_resource_ids]
      .some(value => value.toLowerCase().includes(searchTerm));
  });
  if (newestFirst) visibleIncidents.reverse();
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
      {activeTab === 'flow' && <AppSidebar
        activeTab={activeTab}
        mode={mode}
        setActiveTab={tab => {
          if (tab !== 'flow') handleModeChange('operations');
          setActiveTab(tab);
        }}
        pinned={sidebarPinned}
        onTogglePinned={() => setSidebarPinned((value) => !value)}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />}
      <div className="app-content">
      {/* Top Command Center Header */}
      {activeTab !== 'flow' && <Header
        state={state}
        isConnected={isConnected}
        isRefreshing={isRefreshing}
        activeTab={activeTab}
        mode={mode}
        onModeChange={handleModeChange}
        onRefresh={refresh}
        onTogglePlayPause={handleTogglePlayPause}
        lastUpdatedAt={lastUpdatedAt}
        onNavigate={tab => { setActiveTab(tab); if (tab === 'command') setView('Dispatch'); }}
      >
        <OperationsNav view={activeTab === 'command' ? view : null} onChange={next => {
          setActiveTab('command');
          setView(next);
          setGuideOpen(false);
        }} />
      </Header>}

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
      {playPauseError && (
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

      <section aria-label="Dashboard walkthrough" data-testid="dashboard-guide" className={guideOpen || activeTab === 'flow' ? 'mx-4 my-2 rounded-lg border border-slate-700 bg-slate-900 p-3 text-sm' : 'guide-shortcut'}>
        {guideOpen ? <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>Start here · Step {guideStep + 1} of {GUIDE_STEPS.length}</strong>
            <button type="button" className="rounded border border-slate-600 px-2 py-1" onClick={() => setGuideOpen(false)}>Hide guide</button>
          </div>
          <h2 className="mt-1 font-semibold text-cyan-200">{guide.title}</h2>
          <p className="mt-1">{guide.instruction}</p>
          <p className="mt-1 text-xs text-slate-400">Why: {guide.why}</p>
          <p className="mt-1 text-xs text-slate-400">Backend: {!state && isConnected ? 'Checking connection' : isConnected ? 'Connected' : 'Not connected'} · Feeds: {state?.feed_mode ?? 'unknown'} · LayA: {state?.laya_mode ?? 'unknown'}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="rounded border border-slate-600 px-3 py-1 disabled:opacity-40" disabled={guideStep === 0} onClick={() => setGuideStep(n => n - 1)}>Guide back</button>
            <button type="button" className="rounded border border-cyan-600 px-3 py-1" onClick={showGuideLocation}>Show me where</button>
            <button type="button" className="rounded bg-cyan-800 px-3 py-1 text-white" onClick={() => guideStep === GUIDE_STEPS.length - 1 ? setGuideOpen(false) : setGuideStep(n => n + 1)}>{guideStep === GUIDE_STEPS.length - 1 ? 'Finish guide' : 'Next guide step'}</button>
          </div>
          <p className="mt-1 text-xs text-slate-400">Guide navigation never starts, approves or resets a response.</p>
        </> : <button type="button" aria-label="Open dashboard guide" title="Open dashboard guide" onClick={() => { setGuideStep(0); setGuideOpen(true); }}>{activeTab === 'flow' ? 'Open dashboard guide' : <CircleHelp size={19} />}</button>}
      </section>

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
          <div className="command-dashboard">
            {view === 'Incidents' && (state
              ? <IncidentRegister incidents={incidents} decisions={byIncident} onInspect={inspectIncident} />
              : <p role="status">Waiting for incident data</p>)}
            {view === 'Fleet' && (state ? <>
              <FleetRoster resources={resources} onInspect={inspectIncident} />
              <FleetPool resources={resources} />
            </> : <p role="status">Waiting for fleet data</p>)}
            {view === 'Performance' && (state ? <div className="ops-performance">
              <div><small>Peshawar · Current session</small><h2>Response performance</h2></div>
              <KpiStrip state={state} incidents={incidents} decisions={decisions} resources={resources} latencySeries={latencySeries} />
              <div className="ops-charts">
                <ZoneChart incidents={openIncidents} />
                <section className="surface-panel context-section fleet-context-section">
                  <div className="context-section-heading"><div><span className="section-kicker">RESOURCE READINESS</span><h2>Emergency Fleet</h2></div><span className="context-section-meta">{resources.length} units</span></div>
                  <FleetReadiness resources={resources} />
                </section>
              </div>
              <section className="surface-panel decision-activity">
                <div className="panel-heading">
                  <div className="panel-title"><span className="panel-icon blue"><Brain size={17} /></span><div><h3>AI Decision Activity</h3><p>Latest decisions from the current session</p></div></div>
                  <span className="panel-count">{decisions.length} records</span>
                </div>
                {decisions.length === 0 ? (
                  <div className="decision-empty"><Brain size={22} /><strong>{state ? 'No decisions recorded yet' : 'Waiting for operational data'}</strong><span>{state ? 'AI-generated decisions will appear here as incidents are processed.' : 'Decision records will appear here when the backend snapshot arrives.'}</span></div>
                ) : (
                  <div className="decision-table-scroll">
                    <table className="decision-table">
                      <thead><tr><th>Incident ID</th><th>Decision</th><th>Assigned Resource</th><th>Confidence</th><th>Decision Status</th><th>Timestamp</th></tr></thead>
                      <tbody>{[...decisions].reverse().slice(0, 8).map((decision) => {
                        const statusLabel = decision.state === 'HOLD_FOR_HUMAN' ? 'REVIEW' : decision.state === 'CONTENTION_ESCALATION' ? 'ESCALATE' : decision.state === 'AUTO_APPROVED' ? 'AUTO_DECIDE' : decision.state.replaceAll('_', ' ');
                        const assigned = decision.assigned_resource_ids.map((id) => resources.find((resource) => resource.resource_id === id)?.resource_id ?? id);
                        const expanded = expandedDecisionId === decision.decision_id;
                        return <Fragment key={decision.decision_id}>
                          <tr>
                            <td><button type="button" className="decision-select-button" onClick={() => { setSelectedIncidentId(decision.incident_id); setExpandedDecisionId(expanded ? null : decision.decision_id); }} aria-expanded={expanded}>{decision.incident_id}<ChevronDown size={13} /></button></td>
                            <td>{decision.priority} · {decision.recommended_resources.length ? decision.recommended_resources.map((resource) => resource.replaceAll('_', ' ')).join(', ') : 'No recommendation'}</td>
                            <td>{assigned.length ? assigned.join(', ') : 'N/A'}</td>
                            <td>{decision.overall_confidence != null ? `${Math.round(decision.overall_confidence * 100)}%` : 'N/A'}</td>
                            <td><span className={`decision-state ${decision.state === 'AUTO_APPROVED' ? 'auto' : decision.state === 'HOLD_FOR_HUMAN' ? 'review' : decision.state === 'CONTENTION_ESCALATION' ? 'escalated' : ''}`}>{statusLabel}</span></td>
                            <td><time>{new Date(decision.decision_time_simulated).toLocaleString('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })} UTC</time></td>
                          </tr>
                          {expanded && <tr className="decision-detail-row"><td colSpan={6}><div><span>Decision ID: {decision.decision_id}</span><span>Final state: {statusLabel}</span><span>Recorded reasons: {decision.reasons.length ? decision.reasons.join(' · ') : 'N/A'}</span><button type="button" onClick={() => inspectIncident(decision.incident_id)}>Inspect incident</button></div></td></tr>}
                        </Fragment>;
                      })}</tbody>
                    </table>
                  </div>
                )}
              </section>
            </div> : <p role="status">Waiting for operational data</p>)}
            <div hidden={view !== 'Dispatch'} className={`command-layout ${contextSidebarCollapsed ? 'context-collapsed' : ''}`}>
              <aside id="command-context-sidebar" className={`context-sidebar ${contextSidebarCollapsed ? 'is-collapsed' : ''}`} aria-label="Contextual operations panel" aria-hidden={contextSidebarCollapsed}>
                <section className="context-section alerts-section">
                  <div className="context-section-heading">
                    <h2><span>Open incidents</span> <span className="queue-count">{openIncidents.length}</span></h2>
                    <button type="button" className="queue-sort" aria-label="Newest incidents first" aria-pressed={newestFirst} onClick={() => setNewestFirst(!newestFirst)}>Sort <ArrowDownUp size={14} /></button>
                  </div>
                  {(!isConnected || (state?.audit_write_failed ?? false) || contentionCount > 0 || badDataCount > 0) && <div className="context-alert-list">
                    {!isConnected && <div className="context-alert critical"><WifiOff size={15} /><span><strong>Backend unreachable</strong><small>{lastError ?? 'API connection is unavailable'}</small></span></div>}
                    {state?.audit_write_failed && <div className="context-alert critical"><ShieldAlert size={15} /><span><strong>Audit write failed</strong><small>Current trail may be incomplete</small></span></div>}
                    {contentionCount > 0 && <div className="context-alert warning"><AlertTriangle size={15} /><span><strong>{contentionCount} contention escalation{contentionCount === 1 ? '' : 's'}</strong><small>Resource pool exhausted</small></span></div>}
                    {badDataCount > 0 && <div className="context-alert warning"><ShieldAlert size={15} /><span><strong>{badDataCount} data-quality hold{badDataCount === 1 ? '' : 's'}</strong><small>Held for human review</small></span></div>}
                  </div>}
                  <div className="context-incident-list">
                    <div className="queue-search"><Search size={15} /><input type="search" aria-label="Search incidents" placeholder="Search incident, zone or unit" value={query} onChange={event => setQuery(event.target.value)} />
                      <button type="button" title="Controls" aria-label="Controls" onClick={() => setGuideTarget('.controls-context')}><SlidersHorizontal size={17} /></button>
                    </div>
                    <div className="ops-filters">{['All', 'Assigned', 'Review'].map(filter =>
                      <button type="button" key={filter} aria-pressed={queueFilter === filter} onClick={() => setQueueFilter(filter)}>{filter} <span>{filter === 'All' ? openIncidents.length : openIncidents.filter(item => filter === 'Assigned' ? item.assigned_resource_ids.length > 0 : byIncident.get(item.incident_id)?.state === 'HOLD_FOR_HUMAN').length}</span></button>
                    )}</div>
                    {selectedIncident && selectedIncident.lifecycle !== 'resolved' && !visibleIncidents.includes(selectedIncident) &&
                      <small className="text-slate-400" role="status">Selected incident {selectedIncident.incident_id} is outside these filters.</small>}
                    {visibleIncidents.length ? visibleIncidents.map((incident) => {
                      const incidentDecision = byIncident.get(incident.incident_id);
                      const decisionStatus = incidentDecision?.state.replaceAll('_', ' ') ?? incident.lifecycle.replaceAll('_', ' ');
                      const priority = incidentDecision?.priority ?? incident.severity_hint ?? 'N/A';
                      const priorityTone = priority === 'CRITICAL' || priority === 'severe' ? 'critical' : priority === 'HIGH' ? 'high' : priority === 'MEDIUM' || priority === 'moderate' ? 'moderate' : priority === 'LOW' || priority === 'minor' ? 'low' : 'unknown';
                      const reportedAt = new Date(incident.first_seen_simulated);
                      const reportedLabel = Number.isNaN(reportedAt.getTime()) ? 'Reported time unavailable' : `${reportedAt.toLocaleString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} UTC`;
                      return <button type="button" key={incident.incident_id} title={`${incident.validation_status.replaceAll('_', ' ')} · ${incident.report_count} reports / ${incident.source_ids.length} sources`} aria-pressed={selectedIncidentId === incident.incident_id} className={`context-incident ${selectedIncidentId === incident.incident_id ? 'selected' : ''}`} onClick={() => setSelectedIncidentId(incident.incident_id)}>
                      <IncidentSymbol type={incident.incident_type} />
                      <span className="context-incident-copy">
                        <strong>{incident.incident_id}<i className={`queue-priority priority-tone-${priorityTone}`}>{priority}</i></strong>
                        <small>{incident.incident_type.replaceAll('_', ' ')} · {decisionStatus.toLowerCase().replaceAll('_', ' ')}</small>
                      </span>
                      <span className="queue-location"><MapPin size={13} />{incident.zone}<time title={reportedLabel}>{reportedLabel}</time></span>
                      <span className="queue-progress" aria-hidden="true"><i style={{ width: incident.assigned_resource_ids.length ? '100%' : incidentDecision ? '75%' : '50%' }} /></span>
                    </button>;
                    }) : <div className="context-empty">{openIncidents.length ? 'No matching open incidents.' : state ? 'No active incident notifications.' : 'Waiting for the incident feed.'}</div>}
                  </div>
                  <details className="context-feed-details"><summary>Global feed status</summary><p className="context-feed-note">External feeds are global context; the current API does not link them to this incident.</p><ContextStrip feeds={feeds} /></details>
                </section>

                <section className="context-section system-status-section">
                  <div className="context-section-heading"><div><span className="section-kicker">OPERATIONS</span><h2>System Status</h2></div></div>
                  <div className="system-status-grid">
                    <div className={`system-status-item ${isConnected ? 'status-good' : 'status-critical'}`}><span>Backend</span><strong>{isConnected ? 'Connected' : 'Offline'}</strong></div>
                    <div className={`system-status-item ${state?.last_laya_status === 'ok' ? 'status-good' : state?.last_laya_status === 'error' || state?.last_laya_status === 'unavailable' || state?.last_laya_status === 'invalid_response' ? 'status-critical' : state?.last_laya_status ? 'status-warning' : ''}`}><span>AI engine</span><strong>{state ? `${state.laya_mode} · ${state.last_laya_status ?? 'N/A'}` : 'N/A'}</strong></div>
                    <div className={`system-status-item ${latestVisionStatus === 'ok' ? 'status-good' : latestVisionStatus === 'unavailable' || latestVisionStatus === 'invalid_response' ? 'status-critical' : latestVisionStatus ? 'status-warning' : ''}`}><span>Vision engine</span><strong>{state?.vision_mode ? `${state.vision_mode} · ${latestVisionStatus ?? 'N/A'}` : 'N/A'}</strong></div>
                    <div className={`system-status-item ${state?.running ? 'status-good' : ''}`}><span>Simulation</span><strong>{state ? state.running ? 'Running' : 'Paused' : 'N/A'}</strong></div>
                  </div>
                </section>

                <section className="context-section controls-context">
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
                  <details className="policy-settings-details"><summary>Policy configuration</summary><PolicySandbox position={state?.policy_position ?? 'RESPONSE_TIME'} objectiveWeights={state?.objective_weights} onRefresh={refresh} /></details>
                </section>
              </aside>
              <section className="command-main-column" aria-label="City operations dashboard">
                <div className="dispatch-actions">
                  <button type="button" className="context-toggle-button" onClick={() => setContextSidebarCollapsed((collapsed) => !collapsed)} aria-expanded={!contextSidebarCollapsed} aria-controls="command-context-sidebar">
                    {contextSidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
                    <span className="sr-only">{contextSidebarCollapsed ? 'Show incident queue' : 'Hide incident queue'}</span>
                  </button>
                </div>
                <MapLayer
                  snapshot={snapshot}
                  active={view === 'Dispatch'}
                  incidents={incidents}
                  decisions={decisions}
                  resources={resources}
                  selectedIncidentId={selectedIncidentId}
                  onSelectIncident={setSelectedIncidentId}
                  newIncidentIds={newIds.incidents}
                  hasSnapshot={state !== null}
                  simulation={state?.feed_mode === 'mock'}
                  showIncidentQueue={false}
                  showFleet={false}
                />
                <section className="surface-panel context-section inspector-context">
                  <h2 className="sr-only">Selected Incident</h2>
                  {selectedIncident ? <div className="selected-incident-summary" key={selectedIncident.incident_id}>
                    <div className="dispatch-identity">
                      <IncidentSymbol type={selectedIncident.incident_type} />
                      <div>
                        <div className="selected-incident-title"><strong>{selectedIncident.incident_id}</strong><span>{(selectedIncident.severity_hint ?? selectedDecision?.priority ?? 'N/A').toString().replaceAll('_', ' ')}</span></div>
                        <p>{selectedIncident.incident_type.replaceAll('_', ' ')} · {selectedIncident.zone} · {selectedIncident.lifecycle.replaceAll('_', ' ')}</p>
                      </div>
                      <button type="button" className="trace-action" onClick={event => {
                        const trace = event.currentTarget.closest('section')?.querySelector('details');
                        if (trace) {
                          trace.open = true;
                          trace.querySelector('summary')?.focus();
                          trace.scrollIntoView({ block: 'start' });
                        }
                      }}><SquarePen size={16} />Inspect response</button>
                    </div>
                    <div className="selected-decision-grid">
                      <div><span>AI recommendation</span><strong>{selectedDecision?.recommended_resources.length ? selectedDecision.recommended_resources.map((item) => item.replaceAll('_', ' ')).join(', ') : 'N/A'}</strong></div>
                      <div><span>Confidence</span><strong>{selectedDecision?.overall_confidence != null ? `${(selectedDecision.overall_confidence * 100).toFixed(1)}%` : 'N/A'}</strong></div>
                      <div><span>Deterministic policy</span><strong>{selectedDecision ? `${selectedDecision.policy_id} · ${selectedDecision.priority} · ${selectedDecision.state.replaceAll('_', ' ')}` : 'N/A'}</strong></div>
                      <div><span>Human approval</span><strong>{selectedDecision ? selectedDecision.state === 'HOLD_FOR_HUMAN' ? 'Required' : 'Not required by current decision' : 'N/A'}</strong></div>
                    </div>
                    <ResponseSteps incident={selectedIncident} decision={selectedDecision} />
                  </div> : <div className="context-empty selected-empty">Select an incident from the map or queue to view its response details.</div>}
                  <details className="full-decision-trace">
                    <summary><span>Full decision trace and evidence</span><ChevronDown size={14} /></summary>
                    <IncidentInspector incident={selectedIncident} decision={selectedDecision} resources={resources} auditEntries={auditEntries} onOpenOverrideModal={() => setIsOverrideModalOpen(true)} />
                  </details>
                </section>
              </section>
            </div>
          </div>
        )}

        {activeTab === 'whatif' && (
          <WhatIfSandbox latestDecision={selectedDecision} decisions={decisions} resources={resources} />
        )}

        {activeTab === 'audit' && (
          <>
            <AuditTrail entries={auditEntries} newIds={newIds} />
          </>
        )}

        {activeTab === 'governance' && (
          <GovernanceCenter
            incidents={incidents}
            decisions={decisions}
            resources={resources}
            auditEntries={auditEntries}
            selectedIncidentId={selectedIncidentId}
            onSelectIncident={setSelectedIncidentId}
            onOpenOverride={(incidentId) => {
              setSelectedIncidentId(incidentId);
              setIsOverrideModalOpen(true);
            }}
          />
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
                  setView('Dispatch');
                  if (kind === 'incident') inspectIncident(id);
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
        <span className="ml-auto">JevCity · Research simulation</span>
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
