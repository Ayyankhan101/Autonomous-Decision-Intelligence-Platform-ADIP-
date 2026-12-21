import {entityPos} from './components/ops/opsData';
import {WorkspaceFleet} from './components/WorkspaceFleet';
import {ExecutionStatus} from './components/ExecutionStatus';
import {PlaybackSpeed} from './components/ExecutionStatus';
import {GuidedCity} from './components/GuidedCity'
import './workspace.css';
import './workspace-premium.css';
import './command-center.css';
import {outcome} from './lib/story';
import { JourneyContext,useJourneys } from './components/ops/journeys';
import { EventRail,RouteControls } from './components/EventRail';
import type { MapPoint } from './components/PeshawarMap';
import {useRef} from 'react';
import { useOpsStore } from './components/ops/opsStore';
import { Suspense, lazy, useState, useMemo, useEffect } from 'react';
import { useDashboardData } from './hooks/useDashboardData';
import { useActionToast } from './hooks/useActionToast';
import { useDismissOpenMenus } from './hooks/useDismissOpenMenus';
import { Header } from './components/Header';
import { AppSidebar, type DashboardTab } from './components/AppSidebar';
import { ContextStrip } from './components/ContextStrip';
import { MapLayer } from './components/MapLayer';
import { IncidentInspector } from './components/IncidentInspector';
import { SimulationControls } from './components/SimulationControls';
import { PolicySandbox } from './components/PolicySandbox';
import { OverrideModal } from './components/OverrideModal';
import { ResolveIncidentModal } from './components/ResolveIncidentModal';
import { ToastBanner } from './components/ToastBanner';
import { AuditTrail } from './components/AuditTrail';
import { GovernanceCenter } from './components/GovernanceCenter';
import { DecisionFlow } from './components/DecisionFlow';
import { FlowDesignMockups } from './components/FlowDesignMockups';
import { WhatIfSandbox } from './components/WhatIfSandbox';
import { AlertTriangle, ShieldAlert, WifiOff, UserRoundCheck } from 'lucide-react';
import { api } from './services/api';
import { currentDecisions } from './lib/decisions';
import { filterOpenIncidents } from './lib/incidents';
import { formatResolveSuccess } from './lib/resolveIncident';
import { LandingPage } from './landing/LandingPage';
import type { DashboardMode } from './types/dashboard';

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
    selectReportedIncident,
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

  const [activeTab, setActiveTab] = useState<DashboardTab>(() => new URLSearchParams(window.location.search).get('mode') === 'presenter' ? 'flow' : 'operations');
  const mode: DashboardMode = activeTab === 'flow' ? 'presenter' : 'operations';
  const [sidebarPinned, setSidebarPinned] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [evidence,setEvidence]=useState(false);
  const [trustAuditView, setTrustAuditView] = useState<'assurance' | 'history'>('assurance');
  const [isOverrideModalOpen, setIsOverrideModalOpen] = useState(false);
  const [resolveTargetId, setResolveTargetId] = useState<string | null>(null);
  const { message: toast, show: showToast, dismiss: dismissToast } = useActionToast(8000);
  useDismissOpenMenus();
  const [playPauseError, setPlayPauseError] = useState<string | null>(null);

  const handleModeChange = (nextMode: DashboardMode) => {
    setActiveTab((tab) => nextMode === 'presenter' ? 'flow' : tab === 'flow' ? 'operations' : tab);
    const url = new URL(window.location.href);
    if (nextMode === 'operations') url.searchParams.set('mode', 'operations');
    else url.searchParams.set('mode','presenter');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  };

  // Close override modal when selected decision disappears (e.g. after reset)
  // Derived during render instead of effect to avoid cascading renders
  if (!selectedDecision && isOverrideModalOpen) {
    setIsOverrideModalOpen(false);
  }
  // Same for the resolve dialog when its incident disappears from the snapshot
  const resolveTarget = resolveTargetId
    ? (incidents.find((incident) => incident.incident_id === resolveTargetId) ?? null)
    : null;
  if (resolveTargetId && !resolveTarget) {
    setResolveTargetId(null);
  }
  // Resolved incidents leave the map and the queue; the audit trail keeps them
  const openIncidents = useMemo(() => filterOpenIncidents(incidents), [incidents]);

  // Memoize snapshot so the City Ops scene doesn't re-derive every poll
  const snapshot = useMemo(
    () => ({ state, incidents, decisions, resources, auditEntries }),
    [state, incidents, decisions, resources, auditEntries],
  );

  const [showCityTools,setShowCityTools]=useState(false);
  const [picked,setPicked]=useState<MapPoint|null>(null);
  const director=useRef<HTMLDetailsElement>(null);
  const spatial=['operations','cityops','flow'].includes(activeTab);
  const travel=useJourneys(snapshot,spatial||!!snapshot.state?.execution?.enabled,isConnected);
  const selectIncident = (id: string) => {
    setSelectedIncidentId(id);
    useOpsStore.getState().select({kind:'incident',id});
    const incident = incidents.find(item=>item.incident_id===id);
    if(incident && (state?.feed_mode!=='live'||(incident.lat!=null&&incident.lon!=null))){
      const focusPoint=entityPos(incident.lat,incident.lon,incident.zone,id);
      useOpsStore.setState({focusPoint,zoom:2200,zoneFocus:null,following:null});
    }
  };
  useEffect(() => {
    const store = useOpsStore.getState();
    if (store.selection?.kind === 'resource' && !resources.some(r=>r.resource_id===store.selection?.id)) store.select(null);
    if (!incidents.length && store.selection?.kind==="incident") store.resetView();
    if (store.selection?.kind === 'incident' && !incidents.some(i=>i.incident_id===store.selection?.id)) store.select(null);
  }, [incidents,resources]);
  useEffect(() => {
    if (activeTab === 'flow') return;
    const store = useOpsStore.getState();
    if (selectedIncidentId && store.selection?.kind !== 'resource' && store.selection?.id !== selectedIncidentId) store.select({kind:'incident',id:selectedIncidentId});
    return useOpsStore.subscribe((next,prev)=>{
      if(next.selection===prev.selection) return;
      if(next.selection?.kind==='incident'&&next.selection.id!==selectedIncidentId)setSelectedIncidentId(next.selection.id);
      if(next.selection?.kind==='resource'){
        const incidentId=resources.find(unit=>unit.resource_id===next.selection?.id)?.assigned_incident_id;
        if(incidentId&&incidentId!==selectedIncidentId)setSelectedIncidentId(incidentId);
      }
    });
  },[activeTab,selectedIncidentId,setSelectedIncidentId,resources]);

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
        setActiveTab={tab=>{
          setEvidence(false);
          if(tab==='flow')handleModeChange('presenter');
          else {
            handleModeChange('operations');
            setActiveTab(tab);
          }
        }}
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
      <JourneyContext.Provider value={travel}><main id="app-main" tabIndex={-1} className={`app-main flex-1 w-full space-y-4 focus:outline-none ${activeTab === 'flow' ? 'decision-flow-main' : 'p-4 md:p-6 2xl:px-10'}`}>
        {activeTab === 'flow' && <GuidedCity snapshot={snapshot} selected={selectedIncidentId} select={selectIncident} onReported={selectReportedIncident} connected={isConnected} refresh={refresh} exit={()=>handleModeChange('operations')} menu={()=>setMobileNavOpen(true)}><DecisionFlow decisions={decisions}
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
        /></GuidedCity>}
        {(activeTab === 'operations' || activeTab === 'cityops') && <div className="twin-command">
          <div className="twin-tabs" aria-label="Map view">
            <button aria-pressed={activeTab==='operations'} onClick={()=>setActiveTab('operations')}>2D Map</button>
            <button aria-pressed={activeTab==='cityops'} onClick={()=>setActiveTab('cityops')}>3D City</button>
          </div>
            <span className="command-signal">{incidents.filter(i=>i.lifecycle!=='resolved').length} open · {resources.filter(r=>r.status==='available').length} ready</span>
            {activeTab==='cityops'&&<button className="twin-button" aria-pressed={showCityTools} onClick={()=>setShowCityTools(!showCityTools)}>City tools</button>}
            <details ref={director} className="operations-tools"><summary>Simulation Director</summary><div className="twin-inline">{state?.feed_mode==='mock'&&<PlaybackSpeed refresh={refresh} connected={isConnected}/>}<RouteControls/></div>
              <SimulationControls point={picked} onClearPoint={()=>setPicked(null)} onCreated={(id)=>{selectIncident(id);setPicked(null);}} onReset={()=>{setPicked(null);useOpsStore.getState().select(null);useOpsStore.getState().resetView()}} running={state?.running ?? false} sessionSeed={state?.session_seed ?? 42} scenarioSeed={state?.scenario_seed ?? 7} incidentCount={state?.incident_count ?? 0} decisionCount={state?.decision_count ?? 0} onRefresh={refresh} layaMode={state?.laya_mode ?? 'mock'} visionMode={state?.vision_mode ?? 'mock'} layaStatus={state?.last_laya_status} visionStatus={latestVisionStatus} isLive={state?.feed_mode === 'live'} isRefreshing={isRefreshing} />
              <details className="policy-settings-details"><summary>Advanced policy settings</summary><PolicySandbox position={state?.policy_position ?? 'RESPONSE_TIME'} objectiveWeights={state?.objective_weights} onRefresh={refresh} /></details>
            </details>
            <details className="operations-tools feed-tools"><summary>More</summary><button className="twin-button" onClick={()=>setActiveTab('whatif')}>What-if Simulation</button><h3>External context feeds</h3><p className="context-feed-note">External feeds provide city-wide context. The current API does not link them directly to this incident.</p><ContextStrip feeds={feeds} /></details>
        </div>}
        {activeTab === 'whatif' && <div className="scenario-context"><button className="twin-button" onClick={()=>setActiveTab('operations')}>Back to Command Center</button><WhatIfSandbox latestDecision={selectedDecision} decisions={decisions} resources={resources}/></div>}
        {(activeTab === 'operations'||activeTab==='cityops') && (
          <div className="operations-workspace">
            <MapLayer
              cityView={activeTab==='cityops' ? <Suspense fallback={<p>Loading 3D city…</p>}>
                <OpsView presenting={!showCityTools} snapshot={snapshot} isConnected={isConnected}
                  onOverride={id=>{selectIncident(id);setIsOverrideModalOpen(true)}}
                  onOpenInCommand={(kind,id)=>{if(kind==='incident')selectIncident(id);setActiveTab('operations')}}/>
              </Suspense> : undefined}

              live={state?.feed_mode==='live'}
              point={picked}
              onPick={(p)=>{setPicked(p);if(director.current){director.current.open=true;director.current.scrollIntoView({block:'center'})}}}
              incidents={openIncidents}
              decisions={decisions}
              resources={resources}
              selectedIncidentId={selectedIncidentId}
              onSelectIncident={selectIncident}
              newIncidentIds={newIds.incidents}
              hasSnapshot={state !== null}
              showIncidentQueue
              showFleet={false}
              fleet={<WorkspaceFleet resources={resources} onFollow={()=>setActiveTab('cityops')}/>}
              inspector={<>
            <section className="operations-inspector">
              <div className="incident-heading">
                <span>{selectedIncident?.zone ?? 'Peshawar'} · {selectedIncident?.incident_id ?? 'Incident response'}</span>
                <h3>Incident details</h3>
                {selectedIncident&&<strong>{selectedIncident.incident_type.replaceAll('_',' ')}</strong>}
              </div>
              {selectedIncident ? <div className="operations-detail-content">
                {selectedDecision&&<p className="incident-policy">{outcome[selectedDecision.state]}</p>}
                <ExecutionStatus incident={selectedIncident.incident_id} kind={selectedIncident.incident_type}/>
                {!state?.execution?.enabled && <p>{selectedIncident.assigned_resource_ids.join(', ') || 'No confirmed assignment'}</p>}
                {selectedDecision && <div className="incident-actions">
                  <button className="context-toggle-button" type="button" onClick={()=>setIsOverrideModalOpen(true)}><UserRoundCheck size={15}/> Review decision</button>
                  <button className="twin-button" type="button" onClick={()=>{setEvidence(true);setTrustAuditView('assurance');setActiveTab('audit')}}>Decision record</button>
                </div>}
                <details className="operations-technical"><summary>Advanced Technical Details</summary><IncidentInspector incident={selectedIncident} decision={selectedDecision} resources={resources} auditEntries={auditEntries} onOpenOverrideModal={()=>setIsOverrideModalOpen(true)} onOpenResolveModal={()=>setResolveTargetId(selectedIncident.incident_id)}/></details>
              </div> : <p className="decision-empty">Select a marker or incident.</p>}
            </section>
              </>}
            />

          </div>
        )}

        {activeTab === 'audit' && (
          <div className="trust-audit-page"><div className="workbench-intro"><h2>Decision evidence</h2><p>Inspect the record behind a decision, review human oversight, or verify the audit history.</p></div>
            {state?.execution?.enabled&&<EventRail snapshot={snapshot} selected={selectedIncidentId} onSelect={selectIncident}/>}
            <div className="trust-audit-switch" role="tablist" aria-label="Trust and audit views">
              <button type="button" role="tab" aria-selected={trustAuditView === 'assurance'} className={trustAuditView === 'assurance' ? 'active' : ''} onClick={() => setTrustAuditView('assurance')}>Trust &amp; governance</button>
              <button type="button" role="tab" aria-selected={trustAuditView === 'history'} className={trustAuditView === 'history' ? 'active' : ''} onClick={() => setTrustAuditView('history')}>Audit history</button>
            </div>
            {trustAuditView === 'assurance' ? <GovernanceCenter initialSection={evidence?"explorer":"overview"} incidents={incidents} decisions={decisions} resources={resources} auditEntries={auditEntries} selectedIncidentId={selectedIncidentId} onSelectIncident={selectIncident} onOpenOverride={(incidentId) => { setSelectedIncidentId(incidentId); setIsOverrideModalOpen(true); }} /> : <AuditTrail entries={auditEntries} newIds={newIds} />}
          </div>
        )}

        {spatial && activeTab!=='flow' && <EventRail snapshot={snapshot} selected={selectedIncidentId} onSelect={selectIncident}/>}
      </main></JourneyContext.Provider>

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

      {/* Resolve Incident Dialog */}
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
        <div className="fixed bottom-4 right-4 z-[60] w-[min(28rem,calc(100vw-2rem))]">
          <ToastBanner message={toast} onDismiss={dismissToast} />
        </div>
      )}

      {/* Status bar — build/runtime meta, dim by design */}
      {activeTab !== 'flow' && <footer className="border-t border-slate-900 bg-slate-950/90 px-4 md:px-6 2xl:px-10 py-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-mono text-slate-600">
        <span>ADIP v0.1.0</span>
        <span>{window.location.host}</span>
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
