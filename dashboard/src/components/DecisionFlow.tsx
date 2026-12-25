import { PeshawarMap } from './PeshawarMap';
import { RouteControls } from './EventRail';
import { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CircleAlert, Clock3, LocateFixed, Menu, Radio, ShieldCheck, Workflow } from 'lucide-react';
import type { AuditEntry, DecisionRecord, IncidentRecord, Resource, StatePayload } from '../types/api';
import type { DashboardMode } from '../types/dashboard';
import { dispatchView } from '../lib/resolveIncident';
import { ExperienceModeSwitch } from './ExperienceModeSwitch';

const STEPS = [
  { title: 'Detected', description: 'Incident received' },
  { title: 'Validated', description: 'Input checked' },
  { title: 'AI advice', description: 'Model proposal' },
  { title: 'Policy', description: 'Rules decide' },
  { title: 'Response', description: 'People and resources' },
  { title: 'Audit', description: 'Record preserved' },
] as const;

type Props = {
  decisions?: DecisionRecord[];
  state: StatePayload | null;
  incidents: IncidentRecord[];
  resources: Resource[];
  auditEntries: AuditEntry[];
  selectedIncident: IncidentRecord | null;
  selectedDecision: DecisionRecord | null;
  selectedIncidentId: string | null;
  setSelectedIncidentId: (id: string) => void;
  isConnected: boolean;
  lastUpdatedAt: number | null;
  onModeChange: (mode: DashboardMode) => void;
  onOpenNavigation: () => void;
  theme?: 'default' | 'research-lab' | 'civic-operations' | 'editorial-briefing' | 'signal-spine' | 'civic-hologram' | 'atlas-hologram' | 'aurora-route' | 'daylight-dispatch' | 'trust-graph';
};

function stamp(value?: string | null): string {
  if (!value) return 'Not available';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function simulatedStamp(value?: string | null): string {
  if (!value) return 'Not available';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : `${date.toISOString().replace('T', ' ').slice(0, 16)} UTC · simulated`;
}

function label(value?: string | null): string {
  return value ? value.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase()) : 'Not recorded';
}

function Detail({ name, value }: { name: string; value: string }) {
  return <div className="flow-detail"><dt>{name}</dt><dd>{value}</dd></div>;
}

function ConfidenceTrack({ name, value, color }: { name: string; value: number | null | undefined; color: 'cyan' | 'blue' }) {
  if (value == null) return <div className="flow-chart-row"><span>{name}</span><span className="flow-unavailable">Not available</span></div>;
  const percent = Math.max(0, Math.min(100, Math.round(value * 100)));
  return <div className="flow-chart-row">
    <div className="flow-chart-heading"><span>{name}</span><strong>{percent}%</strong></div>
    <div className="flow-chart-track" role="img" aria-label={`${name}: ${percent}%`}><span className={`flow-chart-fill ${color}`} style={{ transform: `scaleX(${percent / 100})` }} /></div>
  </div>;
}

export function DecisionFlow({ decisions,state, incidents, resources, auditEntries, selectedIncident, selectedDecision, selectedIncidentId, setSelectedIncidentId, isConnected, lastUpdatedAt, onModeChange, onOpenNavigation, theme = 'default' }: Props) {
  const [stage, setStage] = useState<{ incidentId: string | null; index: number }>({ incidentId: null, index: 0 });
  const step = stage.incidentId === selectedIncidentId ? stage.index : 0;
  const changeStep = (index: number) => setStage({ incidentId: selectedIncidentId, index });
  const [showMap,setShowMap]=useState(false);
  const relatedAudit = auditEntries.filter((entry) => entry.incident_id === selectedIncident?.incident_id);
  const latestAudit = relatedAudit[0]; // API returns audit entries newest-first
  const recordedIds = selectedDecision?.assigned_resource_ids.length
    ? selectedDecision.assigned_resource_ids
    : selectedIncident?.assigned_resource_ids ?? [];
  const dispatch = dispatchView(selectedIncident, recordedIds);
  const assignedIds = dispatch.ids;
  const assigned = assignedIds.map((id) => resources.find((resource) => resource.resource_id === id)).filter((resource): resource is Resource => Boolean(resource));
  const status = selectedDecision?.state ?? 'No decision recorded';
  const updated = lastUpdatedAt == null ? 'Waiting for data' : `Data refreshed ${new Date(lastUpdatedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;

  const stageContent = () => {
    if (!selectedIncident) return null;
    switch (step) {
      case 0:
        return <>
          <div className="flow-visual-icon"><LocateFixed size={27} /><span className="flow-radar-ring" /></div>
          <dl className="flow-detail-list">
            <Detail name="Incident" value={label(selectedIncident.incident_type)} />
            <Detail name="Zone" value={label(selectedIncident.zone)} />
            <Detail name="Severity" value={label(selectedIncident.severity_hint)} />
            <Detail name="First reported" value={simulatedStamp(selectedIncident.first_seen_simulated)} />
            <Detail name="Reported by" value={selectedIncident.source_ids.length ? selectedIncident.source_ids.join(', ') : 'Source not recorded'} />
          </dl>
        </>;
      case 1: {
        const validation = selectedIncident.validation_status;
        const validationLabel = validation === 'valid' ? 'Valid input' : validation === 'soft_flagged' ? 'Flagged for review' : 'Rejected input';
        return <>
          <div className={`flow-validation ${validation}`}><ShieldCheck size={25} /><strong>{validationLabel}</strong><span>{selectedIncident.report_count} report{selectedIncident.report_count === 1 ? '' : 's'} from {selectedIncident.source_ids.length} source{selectedIncident.source_ids.length === 1 ? '' : 's'}</span></div>
          <dl className="flow-detail-list"><Detail name="Lifecycle" value={label(selectedIncident.lifecycle)} /><Detail name="Source count" value={String(selectedIncident.source_ids.length)} /><Detail name="Source IDs" value={selectedIncident.source_ids.length ? selectedIncident.source_ids.join(', ') : 'No source IDs recorded'} /></dl>
        </>;
      }
      case 2: {
        const laya = selectedDecision?.laya;
        return <>
          {laya ? <div className="flow-confidence-chart" aria-label="Model and decision confidence">
            <div className="flow-chart-title">Confidence signals <small>reported by separate pipeline stages</small></div>
            <ConfidenceTrack name="AI priority confidence" value={laya.answer_confidence_priority} color="cyan" />
            <ConfidenceTrack name="Decision confidence" value={selectedDecision?.overall_confidence} color="blue" />
          </div> : <div className="flow-visual-empty"><CircleAlert size={22} /><span>AI advice is not recorded for this decision.</span></div>}
          <dl className="flow-detail-list"><Detail name="Suggested priority" value={label(laya?.suggested_priority)} /><Detail name="Suggested resource" value={label(laya?.recommended_resource_type)} /><Detail name="Model status" value={label(laya?.status)} /></dl>
        </>;
      }
      case 3:
        return selectedDecision ? <>
          <div className={`flow-outcome ${selectedDecision.state}`}><span>Deterministic policy outcome</span><strong>{label(selectedDecision.state)}</strong><small>{selectedDecision.priority} priority · {selectedDecision.policy_id} v{selectedDecision.policy_version}</small></div>
          <div className="flow-reason"><span>Why this outcome</span>{selectedDecision.reasons.length ? <ul>{selectedDecision.reasons.map((reason, index) => <li key={`${index}-${reason}`}>{reason}</li>)}</ul> : <p>No policy reason was recorded.</p>}</div>
        </> : <div className="flow-visual-empty"><Clock3 size={22} /><span>Policy decision is pending.</span></div>;
      case 4:
        return <>
          <div className="flow-response-status"><Radio size={24} /><div><strong>{selectedDecision?.override ? 'Human action recorded' : selectedDecision?.state === 'HOLD_FOR_HUMAN' || selectedDecision?.state === 'CONTENTION_ESCALATION' ? 'Human review required' : 'Response status'}</strong><span>{selectedDecision?.override?.operator_id ?? (dispatch.current && assigned.length ? `${assigned.length} resource${assigned.length === 1 ? '' : 's'} assigned` : label(selectedIncident.lifecycle))}</span></div></div>
          {selectedDecision?.override && <p className="flow-review-reason">{selectedDecision.override.reason}</p>}
          <dl className="flow-detail-list"><Detail name={dispatch.current ? 'Assigned resources' : dispatch.heading} value={assigned.length ? assigned.map((resource) => `${label(resource.type)} · ${resource.resource_id}`).join(', ') : assignedIds.length ? assignedIds.join(', ') : 'None recorded'} /><Detail name="Assigned incident state" value={label(selectedIncident.lifecycle)} /></dl>
        </>;
      default:
        return latestAudit ? <>
          <div className="flow-audit-status"><Check size={22} /><div><strong>Audit entry recorded</strong><span>Entry #{latestAudit.entry_id} · {stamp(latestAudit.timestamp)}</span></div></div>
          <dl className="flow-detail-list"><Detail name="Action" value={label(latestAudit.action)} /><Detail name="Actor" value={latestAudit.actor || 'Not recorded'} /><Detail name="Reason" value={latestAudit.reason || 'No reason recorded'} /><Detail name="Entry hash" value={latestAudit.entry_hash || 'Not available'} /></dl>
        </> : <div className="flow-visual-empty"><Clock3 size={22} /><span>No related audit entry is present in the current dashboard records.</span></div>;
    }
  };

  const descriptions = [
    'A new report enters the city response system.',
    'The system checks incident fields and source reports.',
    'The AI model provides advice for the policy engine.',
    'Deterministic policy rules produce the governed outcome.',
    'The system records the response or requests human review.',
    'The resulting action is preserved in the audit record.',
  ];

  return <section className="decision-flow" data-theme={theme} data-testid="decision-flow" aria-labelledby="flow-title">
    <div className="flow-topbar">
      <button className="flow-menu-button" type="button" aria-label="Open navigation" onClick={onOpenNavigation}><Menu size={20} /></button>
      <div className="flow-brand"><span className="flow-brand-mark"><Workflow size={19} /></span><div><span>JevCity · Presenter · read only</span><h1 id="flow-title">Decision Flow</h1></div></div>
      <div className="flow-topbar-actions">
        <span className="flow-mode-context" data-testid="flow-data-mode"><strong>SIMULATION</strong><small>{state ? state.feed_mode === 'live' ? 'External feeds live' : 'External feeds mock' : 'Feed mode unavailable'}</small></span>
        <span className={`flow-connection ${isConnected ? 'connected' : 'disconnected'}`} aria-label={isConnected ? 'Backend connected' : 'Backend offline'}><i /><span>{isConnected ? 'Backend connected' : 'Backend offline'}</span></span>
        <span className="flow-updated">{updated}</span>
        {decisions && <button className="twin-button" aria-pressed={showMap} onClick={()=>setShowMap(!showMap)}>{showMap?'Hide map':'Present map'}</button>}
        <ExperienceModeSwitch mode="presenter" onChange={onModeChange} />
      </div>
    </div>

    {!isConnected && !state && <div className="flow-alert" role="status">Waiting for the backend. The flow will appear when a connection is available.</div>}
    {!isConnected && state && <div className="flow-alert" role="status">Connection lost. Showing the last received data as stale.</div>}

    <div className="flow-incident-row">
      <div><span className="flow-eyebrow">FOLLOW ONE INCIDENT</span><p>See how evidence becomes an operational decision.</p></div>
      <label className="flow-select-wrap"><span className="sr-only">Select incident</span><select data-testid="flow-incident-select" value={selectedIncidentId ?? ''} onChange={(event) => setSelectedIncidentId(event.target.value)} disabled={!incidents.length}>
        {!incidents.length && <option value="">No incidents available</option>}
        {incidents.map((incident) => <option key={incident.incident_id} value={incident.incident_id}>{incident.incident_id} · {label(incident.incident_type)} · {label(incident.zone)}</option>)}
      </select></label>
    </div>

    {showMap && decisions && <section className="presentation-map"><RouteControls/><div><PeshawarMap live={state?.feed_mode==='live'} incidents={incidents} resources={resources} decisions={decisions} selectedIncidentId={selectedIncidentId} onSelectIncident={setSelectedIncidentId}/></div></section>}
    {selectedIncident ? <>
      <div className="flow-current-incident">
        <div><span className="flow-eyebrow">CURRENT INCIDENT</span><h2>{label(selectedIncident.incident_type)} <span>·</span> {label(selectedIncident.zone)}</h2><p>{selectedIncident.incident_id} <span>·</span> {label(selectedIncident.severity_hint)} severity <span>·</span> {selectedIncident.report_count} report{selectedIncident.report_count === 1 ? '' : 's'} <span>·</span> {selectedIncident.source_ids.length} source{selectedIncident.source_ids.length === 1 ? '' : 's'}</p></div>
        <div className={`flow-current-outcome ${selectedDecision?.state ?? 'pending'}`}><span>Latest outcome</span><strong>{label(status)}</strong></div>
      </div>

      <nav className="flow-step-nav" aria-label="Decision process stages">
        <div className="flow-progress-track"><span style={{ transform: theme === 'civic-operations' ? `scaleY(${step / (STEPS.length - 1)})` : `scaleX(${step / (STEPS.length - 1)})` }} /></div>
        <ol>{STEPS.map((item, index) => <li key={item.title} className={index < step ? 'complete' : index === step ? 'current' : 'pending'}>
          <button type="button" onClick={() => changeStep(index)} aria-current={index === step ? 'step' : undefined} aria-label={`Stage ${index + 1}: ${item.title}${index === step ? ', current stage' : ''}`}>
            <span className="flow-step-number">{index < step ? <Check size={14} /> : index + 1}</span><span className="flow-step-copy"><strong>{item.title}</strong><small>{item.description}</small></span>
          </button>
        </li>)}</ol>
      </nav>

      <article className="flow-stage-panel" key={`${selectedIncident.incident_id}-${step}`} data-testid="flow-stage-panel">
        <div className="flow-stage-copy"><span className="flow-eyebrow">STAGE {step + 1} OF {STEPS.length}</span><h2>{STEPS[step].title}</h2><p>{descriptions[step]}</p><div className="flow-stage-disclaimer">Walkthrough of recorded evidence · no system action is triggered by changing stages.</div></div>
        <div className="flow-stage-visual" aria-live="polite">{stageContent()}</div>
      </article>

      <div className="flow-stage-controls"><button type="button" onClick={() => changeStep(Math.max(0, step - 1))} disabled={step === 0}><ArrowLeft size={16} />Previous</button><span>{step + 1} <i>/</i> {STEPS.length}</span><button type="button" onClick={() => changeStep(Math.min(STEPS.length - 1, step + 1))} disabled={step === STEPS.length - 1}>Next stage<ArrowRight size={16} /></button></div>
    </> : <div className="flow-empty-state"><LocateFixed size={30} /><h2>No incident to follow yet</h2><p>When an incident enters the system, its decision path will appear here.</p><button type="button" onClick={() => onModeChange('operations')}>Open Operations</button></div>}
  </section>;
}
