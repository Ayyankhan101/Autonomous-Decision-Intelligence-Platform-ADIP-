import { useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle, CheckCircle2, ChevronDown, CircleHelp, ClipboardCheck,
  Download, FileSearch, Fingerprint, Scale, Search, ShieldAlert,
  ShieldCheck, UserRoundCheck, Workflow,
} from 'lucide-react';
import { api } from '../services/api';
import { currentDecisions } from '../lib/decisions';
import { canOverrideIncident } from '../lib/resolveIncident';
import type {
  AuditEntry, AuditVerifyResponse, DecisionRecord, IncidentRecord, Resource,
} from '../types/api';

type Section = 'overview' | 'explorer' | 'policies' | 'fairness' | 'audit';
type Props = {
  initialSection?:Section;
  incidents: IncidentRecord[];
  decisions: DecisionRecord[];
  resources: Resource[];
  auditEntries: AuditEntry[];
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  onOpenOverride: (incidentId: string) => void;
};

const ZONES = [
  ['north', 'North Sector'], ['south', 'South District'], ['east', 'East Corridor'],
  ['west', 'West Sector'], ['central', 'Central Core'],
] as const;
const sections: { id: Section; label: string; icon: typeof ShieldCheck }[] = [
  { id: 'overview', label: 'Overview', icon: Workflow },
  { id: 'explorer', label: 'Decision explorer', icon: FileSearch },
  { id: 'policies', label: 'Policy evidence', icon: ClipboardCheck },
  { id: 'fairness', label: 'Fairness & bias', icon: Scale },
  { id: 'audit', label: 'Audit integrity', icon: Fingerprint },
];

const pretty = (value?: string | null) => value ? value.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : 'Not available';
const stamp = (value?: string | null) => {
  if (!value) return 'Timestamp not exposed';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 'Timestamp not exposed' : `${parsed.toLocaleString('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })} UTC`;
};
const confidence = (value?: number | null) => value == null ? 'Not available' : `${(value * 100).toFixed(1)}%`;
const outcomeTone = (state?: string) => state === 'AUTO_APPROVED' ? 'good' : state === 'HOLD_FOR_HUMAN' || state === 'MODEL_DEGRADED' ? 'warn' : state === 'REJECTED_INPUT' || state === 'CONTENTION_ESCALATION' ? 'bad' : 'neutral';

function Status({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`gov-status ${tone}`}><i />{children}</span>;
}

function Metric({ label, value, detail, icon: Icon, tone = 'blue' }: { label: string; value: string | number; detail: string; icon: typeof ShieldCheck; tone?: string }) {
  return <article className="gov-metric"><span className={`gov-metric-icon ${tone}`}><Icon size={18} /></span><div><span className="gov-label">{label}</span><strong>{value}</strong><small>{detail}</small></div></article>;
}

export function GovernanceCenter({ initialSection,incidents, decisions, resources, auditEntries, selectedIncidentId, onSelectIncident, onOpenOverride }: Props) {
  const [section, setSection] = useState<Section>(initialSection??'overview');
  const [decisionId, setDecisionId] = useState('');
  const auditWindow=auditEntries.map(e=>e.entry_hash).join('|');
  const [verifiedWindow, setVerifiedWindow]=useState<string|null>(null)
  const [result, setVerify]=useState<AuditVerifyResponse|null>(null)
  const verify=verifiedWindow===auditWindow?result:null;
  const [verifiedAt, setVerifiedAt] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [auditQuery, setAuditQuery] = useState('');
  const [auditType, setAuditType] = useState('all');
  const [auditVerificationFilter, setAuditVerificationFilter] = useState('all');
  const [auditFrom, setAuditFrom] = useState('');
  const [auditTo, setAuditTo] = useState('');

  const chosenDecision = decisions.find((item) => item.decision_id === decisionId)
    ?? [...decisions].reverse().find((item) => item.incident_id === selectedIncidentId)
    ?? decisions[decisions.length - 1];
  const chosenIncident = incidents.find((item) => item.incident_id === (chosenDecision?.incident_id ?? selectedIncidentId));
  const latest = useMemo(() => currentDecisions(decisions), [decisions]);

  const reviewCount = latest.filter((decision) => decision.state === 'HOLD_FOR_HUMAN').length;
  const warningDecisions = latest.filter((decision) => ['MODEL_DEGRADED', 'CONTENTION_ESCALATION', 'REJECTED_INPUT'].includes(decision.state));
  const overrides = decisions.filter((decision) => decision.override);
  const confidenceValues = decisions.map((decision) => decision.overall_confidence).filter((value): value is number => value != null);
  const averageConfidence = confidenceValues.length ? confidenceValues.reduce((total, value) => total + value, 0) / confidenceValues.length : null;
  const stateCounts = ['AUTO_APPROVED', 'HOLD_FOR_HUMAN', 'CONTENTION_ESCALATION', 'REJECTED_INPUT', 'MODEL_DEGRADED']
    .map((state) => ({ state, count: latest.filter((decision) => decision.state === state).length }));

  const runVerification = async () => {
    setVerifying(true);
    setVerifyError(null);
    try {
      const result = await api.auditVerify();
      setVerifiedWindow(auditWindow);
      setVerify(result);
      setVerifiedAt(new Date().toISOString());
    } catch (error) {
      setVerify(null);
      setVerifyError(error instanceof Error ? error.message : String(error));
    } finally {
      setVerifying(false);
    }
  };

  const visibleAudit = auditEntries.filter((entry) => {
    const queryMatch = !auditQuery || [entry.entry_id, entry.action, entry.incident_id, entry.decision_id, entry.actor, entry.reason]
      .some((value) => value?.toLowerCase().includes(auditQuery.toLowerCase()));
    const typeMatch = auditType === 'all' || entry.action.toLowerCase().includes(auditType);
    const time = new Date(entry.timestamp).getTime();
    const fromMatch = !auditFrom || time >= new Date(auditFrom).getTime();
    const toMatch = !auditTo || time <= new Date(`${auditTo}T23:59:59`).getTime();
    const verificationMatch = auditVerificationFilter === 'all'
      || (auditVerificationFilter === 'verified' && verify?.ok === true)
      || (auditVerificationFilter === 'failed' && verify?.ok === false)
      || (auditVerificationFilter === 'unverified' && !verify);
    return queryMatch && typeMatch && fromMatch && toMatch && verificationMatch;
  });

  const selectDecision = (decision: DecisionRecord) => {
    setDecisionId(decision.decision_id);
    onSelectIncident(decision.incident_id);
  };

  const exportReport = () => {
    const report = { generated_at: new Date().toISOString(), verification: verify, verification_error: verifyError, audit_entries: visibleAudit };
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'jevcity-audit-verification-report.json';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const goToIncident = (incidentId: string) => {
    onSelectIncident(incidentId);
    const decision = [...decisions].reverse().find((item) => item.incident_id === incidentId);
    if (decision) setDecisionId(decision.decision_id);
    setSection('explorer');
  };

  return <div className="governance-page">
    <div className="gov-heading-row">
      <div><span className="gov-eyebrow">ASSURANCE WORKSPACE</span><h2>AI Governance &amp; Assurance</h2><p>Review decision evidence, policy outcomes, human oversight and audit integrity.</p></div>
      <div className="gov-heading-state"><ShieldCheck size={16} /><span>Evidence-led view</span></div>
    </div>
    <nav className="gov-tabs" aria-label="Governance sections">
      {sections.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={section === id ? 'active' : ''} onClick={() => setSection(id)} aria-current={section === id ? 'page' : undefined}><Icon size={16} />{label}</button>)}
    </nav>

    {section === 'overview' && <div className="gov-content">
      <div className="gov-metrics-grid">
        <Metric label="Decisions evaluated" value={decisions.length} detail={`${latest.length} current incident outcomes`} icon={Workflow} />
        <Metric label="Recorded warnings" value={warningDecisions.length} detail="Rejected, degraded or escalated outcomes" icon={AlertTriangle} tone={warningDecisions.length ? 'amber' : 'green'} />
        <Metric label="Human review required" value={reviewCount} detail="Current decisions in HOLD_FOR_HUMAN" icon={UserRoundCheck} tone={reviewCount ? 'amber' : 'blue'} />
        <Metric label="Audit chain" value={verify ? verify.ok ? 'Verified' : 'Failed' : 'Not verified'} detail={verify ? `${verify.entry_count} entries · ${stamp(verifiedAt)}` : 'Run a server-side verification to establish status'} icon={Fingerprint} tone={verify?.ok ? 'green' : verify && !verify.ok ? 'red' : 'neutral'} />
      </div>
      <div className="gov-availability-strip"><div><span>Policy check detail</span><strong>Not exposed by current API</strong></div><div><span>Fairness assessment</span><strong>Not evaluated</strong></div><button type="button" onClick={() => setSection('policies')}>View evidence and limitations</button></div>

      <div className="gov-two-col">
        <section className="gov-panel">
          <div className="gov-panel-head"><div><span className="gov-label">CURRENT DECISION OUTCOMES</span><h3>Governance health</h3></div><span className="gov-subtle">Current record by incident</span></div>
          <div className="gov-health-list">{stateCounts.map(({ state, count }) => <div key={state}><span className={`gov-state-marker ${outcomeTone(state)}`} /><span>{pretty(state)}</span><strong>{count}</strong><small>record{count === 1 ? '' : 's'}</small></div>)}</div>
          <p className="gov-note"><CircleHelp size={14} />These are recorded decision states, not an independent certification of policy compliance.</p>
        </section>
        <section className="gov-panel">
          <div className="gov-panel-head"><div><span className="gov-label">DECISION QUALITY DATA</span><h3>Confidence &amp; review coverage</h3></div></div>
          <div className="gov-quality-grid"><div><strong>{confidence(averageConfidence)}</strong><span>Mean recorded confidence</span><small>{confidenceValues.length} of {decisions.length} decisions have confidence data</small></div><div><strong>{reviewCount} / {latest.length || 0}</strong><span>Current outcomes held for review</span><small>Based on HOLD_FOR_HUMAN state only</small></div></div>
          <div className="gov-progress-track" role="img" aria-label={`${reviewCount} of ${latest.length} decisions require human review`}><i style={{ width: `${latest.length ? reviewCount / latest.length * 100 : 0}%` }} /></div>
        </section>
      </div>

      <div className="gov-two-col">
        <section className="gov-panel">
          <div className="gov-panel-head"><div><span className="gov-label">RECENT ACTIVITY</span><h3>Governance events</h3></div><button className="gov-link" type="button" onClick={() => setSection('audit')}>Open audit view</button></div>
          <div className="gov-event-list">
            {[...auditEntries].reverse().slice(0, 6).map((entry) => <button key={entry.entry_id} type="button" onClick={() => { setAuditQuery(entry.entry_id); setSection('audit'); }}><span className="gov-event-icon"><Fingerprint size={15} /></span><span><strong>{pretty(entry.action)}</strong><small>{entry.incident_id ?? 'No incident linked'} · {entry.actor}</small></span><time>{stamp(entry.timestamp)}</time></button>)}
            {overrides.slice(-3).reverse().map((decision) => <button key={`override-${decision.decision_id}`} type="button" onClick={() => goToIncident(decision.incident_id)}><span className="gov-event-icon amber"><UserRoundCheck size={15} /></span><span><strong>Human override recorded</strong><small>{decision.incident_id} · {decision.override?.override_type}</small></span><time>{stamp(decision.override?.timestamp)}</time></button>)}
            {!auditEntries.length && !overrides.length && <div className="gov-empty"><Fingerprint size={20} /><span>No governance or audit events are present in the current snapshot.</span></div>}
          </div>
        </section>
        <section className="gov-panel">
          <div className="gov-panel-head"><div><span className="gov-label">NEEDS ATTENTION</span><h3>Outstanding issues</h3></div><span className="gov-subtle">From current records</span></div>
          <div className="gov-issue-list">
            {latest.filter((decision) => decision.state !== 'AUTO_APPROVED' || incidents.find((incident) => incident.incident_id === decision.incident_id)?.validation_status !== 'valid').slice(0, 8).map((decision) => <button type="button" key={decision.decision_id} onClick={() => goToIncident(decision.incident_id)}><Status tone={outcomeTone(decision.state)}>{pretty(decision.state)}</Status><span><strong>{decision.incident_id}</strong><small>{decision.reasons[0] ?? 'Inspect the recorded evidence and decision state.'}</small></span><ChevronDown size={14} className="gov-rotate" /></button>)}
            {!latest.some((decision) => decision.state !== 'AUTO_APPROVED' || incidents.find((incident) => incident.incident_id === decision.incident_id)?.validation_status !== 'valid') && <div className="gov-empty"><CheckCircle2 size={20} /><span>No non-approved or validation-flagged outcomes appear in current records. This does not indicate a fairness assessment.</span></div>}
          </div>
        </section>
      </div>
    </div>}

    {section === 'explorer' && <div className="gov-content">
      <section className="gov-panel gov-explorer-select"><div><span className="gov-label">DECISION RECORD</span><h3>Inspect a recorded lifecycle</h3><p>Choose any decision record. AI advice, policy outcome and human action are shown separately.</p></div><label className="gov-select-wrap"><span>Decision</span><select value={chosenDecision?.decision_id ?? ''} onChange={(event) => { const found = decisions.find((item) => item.decision_id === event.target.value); if (found) selectDecision(found); }}><option value="">No decision records</option>{[...decisions].reverse().map((decision) => <option key={decision.decision_id} value={decision.decision_id}>{decision.incident_id} · {decision.decision_id} · {pretty(decision.state)}</option>)}</select></label></section>
      {!chosenDecision ? <div className="gov-empty large"><FileSearch size={28} /><strong>No decision records available</strong><span>Decision lifecycle evidence will appear here when it is returned by the application.</span></div> : <>
        <section className="gov-panel gov-incident-overview"><div className="gov-panel-head"><div><span className="gov-label">INCIDENT OVERVIEW</span><h3>{chosenIncident?.incident_id ?? chosenDecision.incident_id}</h3></div><Status tone={outcomeTone(chosenDecision.state)}>{pretty(chosenDecision.state)}</Status></div><div className="gov-facts-grid"><div><span>Category</span><strong>{pretty(chosenIncident?.incident_type)}</strong></div><div><span>Zone</span><strong>{pretty(chosenIncident?.zone)}</strong></div><div><span>Severity hint</span><strong>{pretty(chosenIncident?.severity_hint)}</strong></div><div><span>Validation</span><strong>{pretty(chosenIncident?.validation_status)}</strong></div><div><span>Reported</span><strong>{stamp(chosenIncident?.first_seen_simulated)}</strong></div><div><span>Reports / sources</span><strong>{chosenIncident ? `${chosenIncident.report_count} / ${chosenIncident.source_ids.length}` : 'Not available'}</strong></div></div>{chosenIncident?.notes && <p className="gov-evidence-text">{chosenIncident.notes}</p>}</section>
        <section className="gov-panel"><div className="gov-panel-head"><div><span className="gov-label">EVIDENCE SEQUENCE</span><h3>Decision lifecycle</h3></div><span className="gov-subtle">Unavailable stages remain explicitly unassessed</span></div>
          <div className="evidence-path">
          {[
            ['Model severity',chosenDecision.signals?.severity?.prediction],
            ['LAYA proposal',chosenDecision.laya?.suggested_priority],
            ['Policy '+chosenDecision.policy_id,chosenDecision.matched_rules?.join(', ') || 'No matched rules recorded'],
            ['Recorded outcome',chosenDecision.state.replaceAll('_',' ')],
            ['Oversight',chosenDecision.override?'Override recorded':chosenDecision.state==='HOLD_FOR_HUMAN'?'Review required':'No override recorded']
          ].map(([label,value])=><div key={label}><span>{label}</span><strong>{value??'Not available'}</strong></div>)}
          </div>
          <div className="gov-lifecycle">
            <article><span className="gov-step-number">01</span><div><strong>Incident received</strong><Status tone={chosenIncident ? 'good' : 'neutral'}>{chosenIncident ? 'Recorded' : 'Not available'}</Status><p>{chosenIncident ? `${pretty(chosenIncident.incident_type)} · ${chosenIncident.report_count} report(s) · ${chosenIncident.source_ids.length} source(s)` : 'No incident record was returned.'}</p><small>{stamp(chosenIncident?.first_seen_simulated)}</small></div></article>
            <article><span className="gov-step-number">02</span><div><strong>Input validation</strong><Status tone={chosenIncident?.validation_status === 'valid' ? 'good' : chosenIncident?.validation_status === 'hard_rejected' ? 'bad' : chosenIncident?.validation_status === 'soft_flagged' ? 'warn' : 'neutral'}>{pretty(chosenIncident?.validation_status)}</Status><p>{chosenIncident?.validation_status === 'hard_rejected' ? 'Input was rejected by recorded validation status.' : chosenIncident?.validation_status === 'soft_flagged' ? 'Input carries a soft validation flag.' : chosenIncident?.validation_status === 'valid' ? 'Input is marked valid in the incident record.' : 'Validation result is unavailable.'}</p><small>Validation timestamp not exposed</small></div></article>
            <article><span className="gov-step-number">03</span><div><strong>Independent ML signals</strong><Status tone={chosenDecision.signals ? 'good' : 'neutral'}>{chosenDecision.signals ? 'Signals recorded' : 'Not evaluated'}</Status><p>{chosenDecision.signals ? `Severity: ${chosenDecision.signals.severity.status}; traffic: ${chosenDecision.signals.traffic.status}; data quality: ${chosenDecision.signals.data_quality.data_quality_score}` : 'Signal outputs are not attached to this decision.'}</p><small>Signal-level timestamps are not exposed</small></div></article>
            <article className="advisory-stage"><span className="gov-step-number">04</span><div><strong>LAYA — AI model proposal</strong><Status tone={chosenDecision.laya?.status === 'ok' ? 'good' : chosenDecision.laya ? 'warn' : 'neutral'}>{chosenDecision.laya ? pretty(chosenDecision.laya.status) : 'Not available'}</Status><p>{chosenDecision.laya ? `${chosenDecision.laya.suggested_priority ?? 'Priority N/A'} · ${pretty(chosenDecision.laya.recommended_resource_type)} · confidence ${confidence(chosenDecision.laya.answer_confidence_priority)}` : 'No LAYA advisory is attached to this record.'}</p><small>AI recommendation — not final authority</small></div></article>
            <article className="policy-stage"><span className="gov-step-number">05</span><div><strong>Deterministic policy outcome</strong><Status tone={outcomeTone(chosenDecision.state)}>{pretty(chosenDecision.state)}</Status><p>{chosenDecision.policy_id} · v{chosenDecision.policy_version} · {pretty(chosenDecision.policy_position ?? chosenDecision.laya?.final_decision_source)}</p><small>Recorded policy result · {stamp(chosenDecision.decision_time_simulated)}</small></div></article>
            <article><span className="gov-step-number">06</span><div><strong>Fairness &amp; equity assessment</strong><Status tone="neutral">Not evaluated</Status><p>No incident-level fairness assessment is present in the decision schema.</p><small>No inference made from operational zone</small></div></article>
            <article><span className="gov-step-number">07</span><div><strong>Final system outcome</strong><Status tone={outcomeTone(chosenDecision.state)}>{pretty(chosenDecision.state)}</Status><p>Priority {chosenDecision.priority}; resources assigned: {chosenDecision.assigned_resource_ids.length}; recommended: {chosenDecision.recommended_resources.map(pretty).join(', ') || 'none recorded'}.</p><small>{stamp(chosenDecision.decision_time_simulated)}</small></div></article>
            <article><span className="gov-step-number">08</span><div><strong>Human approval or override</strong><Status tone={chosenDecision.override ? 'warn' : chosenDecision.state === 'HOLD_FOR_HUMAN' ? 'warn' : 'neutral'}>{chosenDecision.override ? 'Override recorded' : chosenDecision.state === 'HOLD_FOR_HUMAN' ? 'Review required' : 'No override recorded'}</Status><p>{chosenDecision.override ? `${chosenDecision.override.operator_id}: ${chosenDecision.override.override_type} — ${chosenDecision.override.reason}` : chosenDecision.state === 'HOLD_FOR_HUMAN' ? 'The current decision state indicates a human review hold.' : 'No human action is attached to this record.'}</p><small>{chosenDecision.override ? stamp(chosenDecision.override.timestamp) : 'Human action timestamp not available'}</small></div></article>
          </div>
        </section>
        <div className="gov-two-col"><section className="gov-panel"><div className="gov-panel-head"><div><span className="gov-label">POLICY ENGINE — FINAL AUTHORITY</span><h3>Outcome and recorded rules</h3></div></div><div className="gov-facts-grid"><div><span>Final state</span><strong>{pretty(chosenDecision.state)}</strong></div><div><span>Decision source</span><strong>{pretty(chosenDecision.laya?.final_decision_source)}</strong></div><div><span>Overall confidence</span><strong>{confidence(chosenDecision.overall_confidence)}</strong></div><div><span>Confidence threshold</span><strong>Not exposed</strong></div><div><span>Guardrail applied</span><strong>{chosenDecision.laya?.guardrail_applied == null ? 'Not available' : chosenDecision.laya.guardrail_applied ? 'Yes' : 'No'}</strong></div><div><span>Resource assignment</span><strong>{chosenDecision.assigned_resource_ids.join(', ') || 'None recorded'}</strong></div></div><div className="gov-chip-list">{chosenDecision.matched_rules.length ? chosenDecision.matched_rules.map((rule) => <span key={rule}>{rule}</span>) : <span>No matched rule identifiers recorded</span>}</div><p className="gov-note"><CircleHelp size={14} />Matched rule identifiers are evidence of recorded rules, not per-rule pass/fail results.</p></section>
          <section className="gov-panel"><div className="gov-panel-head"><div><span className="gov-label">HUMAN OVERSIGHT</span><h3>Review and available action</h3></div></div><p className="gov-evidence-text">{chosenDecision.state === 'HOLD_FOR_HUMAN' ? 'This recorded outcome requires human review.' : chosenDecision.override ? 'A human override action is recorded for this decision.' : 'The record does not indicate a human review hold or contain an override.'}</p>{chosenDecision.override && <div className="gov-override-record"><strong>{chosenDecision.override.operator_id}</strong><span>{pretty(chosenDecision.override.override_type)} · {stamp(chosenDecision.override.timestamp)}</span><p>{chosenDecision.override.reason}</p></div>}{chosenIncident && !canOverrideIncident(chosenIncident) ? <p className="gov-evidence-text">Resolved: overrides are closed.</p> : <button className="gov-button secondary" type="button" onClick={() => onOpenOverride(chosenDecision.incident_id)}><UserRoundCheck size={15} />Open existing human override flow</button>}<small className="gov-caveat">The existing policy and approval handler remains authoritative.</small></section></div>
      </>}
    </div>}

    {section === 'policies' && <div className="gov-content">
      <div className="gov-callout"><CircleHelp size={17} /><div><strong>Evidence view, not a new rules engine</strong><p>Only fields returned by the current API are evaluated here. Policy definitions, per-rule outcomes and confidence thresholds are not exposed, so those checks are marked unavailable rather than inferred.</p></div></div>
      <section className="gov-panel gov-explorer-select"><div><span className="gov-label">INCIDENT / DECISION</span><h3>Policy evidence</h3><p>Inspect the actual validation, signals, rule identifiers and outcome captured in a decision record.</p></div><label className="gov-select-wrap"><span>Decision</span><select value={chosenDecision?.decision_id ?? ''} onChange={(event) => { const found = decisions.find((item) => item.decision_id === event.target.value); if (found) selectDecision(found); }}><option value="">No decision records</option>{[...decisions].reverse().map((item) => <option key={item.decision_id} value={item.decision_id}>{item.incident_id} · {item.decision_id}</option>)}</select></label></section>
      {!chosenDecision ? <div className="gov-empty large">No decision evidence is available.</div> : <div className="gov-policy-grid">
        <section className="gov-panel"><div className="gov-panel-head"><div><span className="gov-label">A · EMERGENCY RESPONSE</span><h3>Priority and allocation</h3></div></div><Evidence label="Incident validation" value={pretty(chosenIncident?.validation_status)} tone={chosenIncident?.validation_status === 'valid' ? 'good' : chosenIncident?.validation_status === 'hard_rejected' ? 'bad' : chosenIncident?.validation_status === 'soft_flagged' ? 'warn' : 'neutral'} evidence={chosenIncident?.incident_id ?? 'Incident record unavailable'} /><Evidence label="Priority outcome" value={chosenDecision.priority} tone="blue" evidence={`${chosenDecision.policy_id} v${chosenDecision.policy_version}`} /><Evidence label="Resource recommendation / assignment" value={`${chosenDecision.recommended_resources.map(pretty).join(', ') || 'None'} / ${chosenDecision.assigned_resource_ids.join(', ') || 'None'}`} tone="neutral" evidence={`${chosenDecision.available_resource_ids.length} available resource IDs recorded`} /><Evidence label="Response-time objective" value="Not evaluated" tone="neutral" evidence="No response-time objective result is exposed" /></section>
        <section className="gov-panel"><div className="gov-panel-head"><div><span className="gov-label">B · AI SAFETY</span><h3>Validation and model signals</h3></div></div><Evidence label="Severity signal" value={chosenDecision.signals.severity.prediction ?? chosenDecision.signals.severity.status} tone={chosenDecision.signals.severity.status === 'ok' ? 'good' : 'warn'} evidence={`Confidence ${confidence(chosenDecision.signals.severity.confidence)}`} /><Evidence label="Traffic signal" value={chosenDecision.signals.traffic.status} tone={chosenDecision.signals.traffic.status === 'ok' ? 'good' : 'warn'} evidence={`Congestion delta ${chosenDecision.signals.traffic.predicted_congestion_delta ?? 'N/A'} · confidence ${confidence(chosenDecision.signals.traffic.confidence)}`} /><Evidence label="Data quality" value={chosenDecision.signals.data_quality.anomaly ? 'Anomaly recorded' : 'No anomaly recorded'} tone={chosenDecision.signals.data_quality.anomaly ? 'warn' : 'neutral'} evidence={`Score ${chosenDecision.signals.data_quality.data_quality_score} · ${chosenDecision.signals.data_quality.reasons.join('; ') || 'No reason text recorded'}`} /><Evidence label="Confidence threshold / injection checks" value="Not exposed" tone="neutral" evidence="The API does not return threshold values or per-check results" /></section>
        <section className="gov-panel"><div className="gov-panel-head"><div><span className="gov-label">C · HUMAN OVERSIGHT</span><h3>Review and override</h3></div></div><Evidence label="Human review state" value={chosenDecision.state === 'HOLD_FOR_HUMAN' ? 'Review required' : chosenDecision.override ? 'Override recorded' : 'No review hold recorded'} tone={chosenDecision.state === 'HOLD_FOR_HUMAN' ? 'warn' : chosenDecision.override ? 'blue' : 'neutral'} evidence={chosenDecision.override ? `${chosenDecision.override.operator_id} · ${chosenDecision.override.reason}` : 'Based on decision state and attached override only'} /><Evidence label="Escalation state" value={pretty(chosenDecision.state)} tone={outcomeTone(chosenDecision.state)} evidence={chosenDecision.reasons.join('; ') || 'No reason string recorded'} /></section>
        <section className="gov-panel"><div className="gov-panel-head"><div><span className="gov-label">D · OPERATIONAL CONTEXT</span><h3>Trust and matched rules</h3></div></div><Evidence label="Source trust" value={chosenDecision.trust ? `${chosenDecision.trust.flagged_sources.length} flagged sources` : 'Not available'} tone={chosenDecision.trust?.flagged_sources.length ? 'warn' : 'neutral'} evidence={chosenDecision.trust ? `Mean veracity ${chosenDecision.trust.mean_veracity} · ${chosenDecision.trust.flagged_sources.join(', ') || 'no flagged source IDs'}` : 'Trust evidence is not attached to this record'} /><Evidence label="Matched rule identifiers" value={chosenDecision.matched_rules.length ? chosenDecision.matched_rules.join(', ') : 'None recorded'} tone="neutral" evidence="Per-rule evaluation outcomes are not exposed" /><Evidence label="Duplicate / conflicting reports" value="Not evaluated" tone="neutral" evidence="No explicit duplicate/conflict result is exposed in this record" /></section>
      </div>}
    </div>}

    {section === 'fairness' && <div className="gov-content">
      <div className="gov-callout"><Scale size={17} /><div><strong>Descriptive operational comparison — not a fairness verdict</strong><p>Zones are operational areas, not demographic groups. Differences below are signals for review only. The current API has no fairness assessment, demographic attributes or response-time outcomes.</p></div></div>
      <section className="gov-panel"><div className="gov-panel-head"><div><span className="gov-label">CURRENT SNAPSHOT</span><h3>Resource availability and incident coverage by zone</h3></div><span className="gov-subtle">{incidents.length} incident records · {resources.length} resource records</span></div>
        <div className="gov-table-scroll"><table className="gov-table"><thead><tr><th>Operational zone</th><th>Incident records</th><th>Available units</th><th>Assigned / busy units</th><th>Offline units</th><th>Notes</th></tr></thead><tbody>{ZONES.map(([zone, label]) => { const zoneIncidents = incidents.filter((incident) => incident.zone === zone); const zoneResources = resources.filter((resource) => resource.zone === zone); const available = zoneResources.filter((resource) => resource.status === 'available').length; const deployed = zoneResources.filter((resource) => resource.status === 'assigned' || resource.status === 'busy').length; const offline = zoneResources.filter((resource) => resource.status === 'offline').length; return <tr key={zone}><td>{label}</td><td>{zoneIncidents.length}</td><td>{available} / {zoneResources.length}</td><td>{deployed}</td><td>{offline}</td><td>{zoneResources.length === 0 ? 'No resource records' : zoneIncidents.length === 0 ? 'No incident sample in snapshot' : 'Snapshot counts only'}</td></tr>; })}</tbody></table></div>
        <p className="gov-note"><CircleHelp size={14} />Resource home zones and current statuses are shown as supplied. They do not establish need, response adequacy or equitable service.</p>
      </section>
      <div className="gov-two-col"><section className="gov-panel"><div className="gov-panel-head"><div><span className="gov-label">DATA COVERAGE</span><h3>What can be compared</h3></div></div><div className="gov-coverage-list"><Evidence label="Resource inventory by zone" value={resources.length ? `${resources.length} records` : 'No data'} tone={resources.length ? 'blue' : 'neutral'} evidence="Current resource status and home zone" /><Evidence label="Incident sample by zone" value={`${incidents.length} records`} tone={incidents.length ? 'blue' : 'neutral'} evidence="Incident records returned in latest snapshot" /><Evidence label="Response-time outcomes" value="Not available" tone="neutral" evidence="No per-incident response-time field is supplied" /></div></section><section className="gov-panel"><div className="gov-panel-head"><div><span className="gov-label">LIMITATIONS</span><h3>Interpret carefully</h3></div></div><ul className="gov-limit-list"><li>Zone counts are descriptive and are not adjusted for population, demand, severity or geography.</li><li>Resource availability is a point-in-time snapshot; it does not show dispatch delay or service quality.</li><li>Decision consistency cannot be established without a defined comparable-case method and complete evaluation records.</li><li>No demographic or sensitive attributes are collected or inferred here.</li></ul></section></div>
    </div>}

    {section === 'audit' && <div className="gov-content">
      <section className="gov-panel gov-audit-summary"><div><span className="gov-label">SERVER-SIDE CHAIN CHECK</span><h3>Cryptographic audit verification</h3><p>Verification recomputes the existing SHA-256 chain through the audit API. A success state is shown only after that request returns successfully.</p></div><div className="gov-audit-actions"><button className="gov-button primary" type="button" onClick={() => void runVerification()} disabled={verifying}><Fingerprint size={16} />{verifying ? 'Verifying chain…' : 'Verify audit chain'}</button><button className="gov-button secondary" type="button" onClick={exportReport} disabled={!verify && !verifyError}><Download size={15} />Export report</button></div></section>
      <div className="gov-audit-result">{verifyError ? <Status tone="bad">Verification request failed: {verifyError}</Status> : verify ? <><Status tone={verify.ok ? 'good' : 'bad'}>{verify.ok ? `Chain verified · ${verify.entry_count} entries rehashed` : `Chain verification failed at entry ${verify.broken_at ?? 'unknown'} of ${verify.entry_count}`}</Status><span>Verified at {stamp(verifiedAt)}</span>{verify.broken_at != null && <span>Failing entry: {auditEntries[verify.broken_at - 1]?.entry_id ?? `index ${verify.broken_at}`} (server reports one-based position)</span>}</> : <Status tone="neutral">Not verified in this session</Status>}</div>
      <section className="gov-panel"><div className="gov-panel-head"><div><span className="gov-label">APPEND-ONLY RECORDS</span><h3>Audit events and hash links</h3></div><span className="gov-subtle">{auditEntries.length} entries in current snapshot</span></div>
        <div className="gov-audit-filters"><label><Search size={14} /><input aria-label="Search audit events" placeholder="Search IDs, actor, action or reason" value={auditQuery} onChange={(event) => setAuditQuery(event.target.value)} /></label><select aria-label="Filter by event type" value={auditType} onChange={(event) => setAuditType(event.target.value)}><option value="all">All event types</option><option value="override">Overrides</option><option value="decision">Decisions</option><option value="policy">Policy events</option><option value="incident">Incident events</option></select><select aria-label="Filter by audit chain verification status" value={auditVerificationFilter} onChange={(event) => setAuditVerificationFilter(event.target.value)}><option value="all">All verification states</option><option value="verified">Chain verified</option><option value="failed">Chain failed</option><option value="unverified">Not verified</option></select><label className="gov-date-filter">From<input type="date" value={auditFrom} onChange={(event) => setAuditFrom(event.target.value)} /></label><label className="gov-date-filter">To<input type="date" value={auditTo} onChange={(event) => setAuditTo(event.target.value)} /></label></div>
        <div className="gov-audit-list">{visibleAudit.map((entry) => <details key={entry.entry_id} className="gov-audit-entry"><summary><span className="gov-audit-id">#{entry.entry_id}</span><span className="gov-audit-action">{entry.action}</span><span className="gov-audit-related">{entry.incident_id ?? 'No incident'}{entry.decision_id ? ` · ${entry.decision_id}` : ''}</span><time>{stamp(entry.timestamp)}</time><ChevronDown size={15} /></summary><div className="gov-hash-grid"><div><span>Actor / reason</span><strong>{entry.actor} · {entry.reason || 'No reason recorded'}</strong></div><div><span>Previous hash</span><code>{entry.previous_hash || 'Not present'}</code></div><div><span>Current SHA-256 hash</span><code>{entry.entry_hash || 'Not present'}</code></div><div><span>Policy version / event mode</span><strong>{entry.policy_version ?? 'N/A'} · {entry.dry_run ? 'Dry run' : 'Operational record'}</strong></div></div>{entry.incident_id && <button className="gov-link" type="button" onClick={() => goToIncident(entry.incident_id!)}>Inspect associated incident</button>}</details>)}{!visibleAudit.length && <div className="gov-empty"><Fingerprint size={20} /><span>No audit events match these filters.</span></div>}</div>
        <p className="gov-note"><ShieldAlert size={14} />The available verification endpoint returns chain-level status and a failing entry position; it does not return per-entry verification flags. The filter therefore does not claim individual records are verified.</p>
      </section>
    </div>}
  </div>;
}

function Evidence({ label, value, tone, evidence }: { label: string; value: string; tone: string; evidence: string }) {
  return <div className="gov-evidence-row"><div><strong>{label}</strong><span>{evidence}</span></div><Status tone={tone}>{value}</Status></div>;
}
