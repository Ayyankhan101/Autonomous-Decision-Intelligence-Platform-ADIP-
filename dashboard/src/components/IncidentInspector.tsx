import type React from 'react';
import { useId, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Brain,
  ClipboardCheck,
  CheckCircle2,
  Cpu,
  FileCheck,
  HelpCircle,
  Inbox,
  Lock,
  Scale,
  Siren,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import type {
  AuditEntry,
  DecisionRecord,
  DecisionState,
  IncidentRecord,
  Priority,
  Resource,
} from '../types/api';
import { useCan } from '../hooks/useAccess';
import { canOverrideIncident, canResolveIncident, dispatchView } from '../lib/resolveIncident';
import { NO_PERMISSION } from '../lib/trust';
import { unitReviewView } from './unitReview';
import { VisionEvidence } from './VisionEvidence';
import { decidedPriority } from '../lib/cases';

interface IncidentInspectorProps {
  incident: IncidentRecord | null;
  decision: DecisionRecord | null;
  /** The record that policy itself made. After a signed override `decision` is the signed copy. */
  policy?: DecisionRecord | null;
  /** The priority that policy or a person decided. Null when the stored one is only a filler. */
  priority: Priority | null;
  resources: Resource[];
  auditEntries?: AuditEntry[];
  onOpenOverrideModal: () => void;
  onOpenResolveModal: () => void;
}

export const IncidentInspector: React.FC<IncidentInspectorProps> = ({
  incident,
  decision,
  policy = decision,
  priority,
  resources,
  auditEntries = [],
  onOpenOverrideModal,
  onOpenResolveModal,
}) => {
  const [advisoryVisible, setAdvisoryVisible] = useState(true);
  // A button that the role may not use stays visible and says why. The dialogs and the server refuse as well.
  const mayDecide = useCan('decide');
  const mayResolve = useCan('resolve');
  const why = useId();

  if (!incident) {
    const pipeline = [
      { label: 'Incident Received', icon: Inbox },
      { label: 'Privacy Screening', icon: ShieldAlert },
      { label: 'Fairness Screening', icon: Scale },
      { label: 'AI Analysis', icon: Brain },
      { label: 'Resource Allocation', icon: Siren },
      { label: 'Decision Issued', icon: ClipboardCheck },
    ];
    return (
      <section className="inspector-empty">
        <div className="inspector-empty-heading"><span className="panel-icon blue"><Activity size={18} /></span><div><h3>Decision Inspector</h3><p>Select an incident to explore how ADIP evaluates situations and generates decisions.</p></div></div>
        <div className="pipeline-note">Decision process overview · these stages are illustrative and do not represent a live incident.</div>
        <ol className="pipeline-flow" aria-label="ADIP decision process overview">
          {pipeline.map(({ label, icon: Icon }, index) => <li key={label} className="pipeline-stage"><span className="pipeline-icon"><Icon size={17} /></span><span>{label}</span>{index < pipeline.length - 1 && <ArrowRight className="pipeline-arrow" size={14} />}</li>)}
        </ol>
        <div className="inspector-hint"><HelpCircle size={15} /><span>Select an incident from the city map or active incidents list to inspect it.</span></div>
      </section>
    );
  }

  const laya = decision?.laya;
  const signals = decision?.signals;
  const override = decision?.override;
  const unitReview = decision ? unitReviewView(decision) : null;

  const assignedUnits = resources.filter((r) =>
    incident.assigned_resource_ids.includes(r.resource_id)
  );
  const dispatch = dispatchView(incident, decision?.assigned_resource_ids ?? []);
  const relatedAudit = auditEntries.filter((entry) =>
    (decision && entry.decision_id === decision.decision_id) || entry.incident_id === incident.incident_id
  ).at(-1);

  const ageSec = Math.max(
    0,
    Math.floor(
      (new Date(incident.latest_simulated).getTime() -
        new Date(incident.first_seen_simulated).getTime()) /
        1000
    )
  );
  const ageLabel =
    ageSec < 60
      ? `${ageSec}s`
      : ageSec < 3600
        ? `${Math.floor(ageSec / 60)}m ${ageSec % 60}s`
        : `${Math.floor(ageSec / 3600)}h ${Math.floor((ageSec % 3600) / 60)}m`;

  const policyPriority = decidedPriority(policy ? [policy] : []);
  const isDiverged =
    laya &&
    laya.suggested_priority &&
    policyPriority &&
    laya.suggested_priority !== policyPriority;

  const reviewRequired = decision?.state === 'HOLD_FOR_HUMAN' || decision?.state === 'CONTENTION_ESCALATION';
  const reviewStatus = !decision
    ? 'Decision unavailable'
    : decision.state === 'HOLD_FOR_HUMAN'
      ? 'Human review required'
      : decision.state === 'CONTENTION_ESCALATION'
        ? 'Escalated for review'
        : decision.state === 'OVERRIDE_ACTIVE'
          ? 'Override recorded'
          : decision.state === 'AUTO_APPROVED'
            ? 'Automatic approval recorded'
            : 'Review requirement not exposed';
  const finalStageStatus = !decision
    ? 'pending'
    : decision.state === 'HOLD_FOR_HUMAN' || decision.state === 'CONTENTION_ESCALATION'
      ? 'review'
      : decision.state === 'REJECTED_INPUT' || decision.state === 'MODEL_DEGRADED'
        ? 'failed'
        : 'completed';
  const pipeline = [
    { label: 'Incident Received', icon: Inbox, status: 'completed', target: 'incident-overview' },
    { label: 'Incident Validation', icon: ShieldAlert, status: incident.validation_status === 'hard_rejected' ? 'failed' : incident.validation_status === 'soft_flagged' ? 'review' : incident.validation_status === 'valid' ? 'completed' : 'pending', target: 'incident-overview' },
    { label: 'Independent ML Signals', icon: Cpu, status: decision?.signals ? 'completed' : 'pending', target: 'ml-signals' },
    { label: 'LAYA AI Advisory', icon: Brain, status: !laya ? 'pending' : laya.status === 'ok' ? 'completed' : ['unavailable', 'error', 'invalid_response', 'timeout'].includes(laya.status) ? 'failed' : 'pending', target: 'laya-advisory' },
    { label: 'Deterministic Policy', icon: Scale, status: decision ? 'completed' : 'pending', target: 'policy-decision' },
    { label: 'Decision / Human Review', icon: UserCheck, status: finalStageStatus, target: 'human-review' },
  ];

  const jumpTo = (target: string) => {
    document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const getPriorityColor = (p?: Priority | string | null) => {
    switch (p) {
      case 'CRITICAL':
        return 'text-red-400 bg-red-950/60 border-red-500/50';
      case 'HIGH':
        return 'text-amber-400 bg-amber-950/60 border-amber-500/50';
      case 'MEDIUM':
        return 'text-yellow-400 bg-yellow-950/60 border-yellow-500/50';
      case 'LOW':
        return 'text-blue-400 bg-blue-950/60 border-blue-500/50';
      default:
        return 'text-slate-400 bg-slate-950/60 border-slate-700';
    }
  };

  const getStateColor = (s?: DecisionState | string) => {
    switch (s) {
      case 'AUTO_APPROVED':
        return 'text-emerald-400 bg-emerald-950/60 border-emerald-500/50';
      case 'HOLD_FOR_HUMAN':
        return 'text-cyan-400 bg-cyan-950/60 border-cyan-500/50';
      case 'CONTENTION_ESCALATION':
        return 'text-rose-400 bg-rose-950/60 border-rose-500/50';
      case 'OVERRIDE_ACTIVE':
        return 'text-cyan-400 bg-cyan-950/60 border-cyan-500/50';
      case 'MODEL_DEGRADED':
        return 'text-orange-400 bg-orange-950/60 border-orange-500/50';
      case 'REJECTED_INPUT':
        return 'text-slate-400 bg-slate-950/60 border-slate-700';
      default:
        return 'text-slate-400 bg-slate-950/60 border-slate-700';
    }
  };

  return (
    <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4 shadow-md flex flex-col gap-4">
      <div className="inspector-title-row"><div><div className="section-kicker">RESPONSE TRACE</div><h3>Decision Inspector</h3></div>{decision && <span className={`inspector-outcome ${getStateColor(decision.state)}`}>{decision.state.replaceAll('_', ' ')}</span>}</div>
      <div id="incident-overview" className="inspector-section-anchor">
      <div className="inspector-section-heading"><h4>Incident Overview</h4><span>Source record</span></div>
      <div className="inspector-summary-grid">
        <section className="inspector-summary-card"><h4>Incident Information</h4><dl>
          <div><dt>Incident</dt><dd>{incident.incident_id}</dd></div>
          <div><dt>Type / zone</dt><dd>{incident.incident_type.replaceAll('_', ' ')} · {incident.zone}</dd></div>
          <div><dt>Severity</dt><dd>{incident.severity_hint ?? priority ?? 'N/A'}</dd></div>
          <div><dt>Status</dt><dd>{incident.lifecycle.replaceAll('_', ' ')}</dd></div>
          <div><dt>First seen</dt><dd>{new Date(incident.first_seen_simulated).toLocaleString('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })} UTC</dd></div>
        </dl></section>
        <section className="inspector-summary-card"><h4>Newest decision record</h4><dl>
          <div><dt>Outcome</dt><dd>{decision?.state.replaceAll('_', ' ') ?? 'N/A'}</dd></div>
          <div><dt>Priority</dt><dd>{priority ?? 'Not set'}</dd></div>
          <div><dt>Assigned units</dt><dd>{assignedUnits.length ? assignedUnits.map((unit) => unit.resource_id).join(', ') : 'N/A'}</dd></div>
          <div><dt>Confidence</dt><dd>{decision?.overall_confidence != null ? `${(decision.overall_confidence * 100).toFixed(1)}%` : 'N/A'}</dd></div>
          <div><dt>Review</dt><dd>{decision?.state === 'HOLD_FOR_HUMAN' ? 'Human review required' : decision?.state === 'CONTENTION_ESCALATION' ? 'Escalated' : decision?.state === 'AUTO_APPROVED' ? 'Automatic' : decision?.state?.replaceAll('_', ' ') ?? 'N/A'}</dd></div>
        </dl></section>
        <section className="inspector-summary-card"><h4>Audit Information</h4><dl>
          <div><dt>Audit record</dt><dd>{relatedAudit?.entry_id ?? 'N/A'}</dd></div>
          <div><dt>Recorded at</dt><dd>{relatedAudit ? new Date(relatedAudit.timestamp).toLocaleString('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }) : 'N/A'}</dd></div>
          <div><dt>Verification</dt><dd>{relatedAudit ? 'Chain verification is available in Trust & Audit' : 'No matching audit record in current feed'}</dd></div>
          <div><dt>Entry hash</dt><dd className="hash-value" title={relatedAudit?.entry_hash}>{relatedAudit ? `${relatedAudit.entry_hash.slice(0, 14)}…` : 'N/A'}</dd></div>
        </dl></section>
      </div>
      </div>
      <section className="incident-pipeline-section" aria-labelledby="incident-pipeline-title">
        <div className="inspector-section-heading"><h4 id="incident-pipeline-title">Decision Pipeline</h4><span>Statuses from the selected incident and decision record</span></div>
        <ol className="pipeline-flow live-pipeline">
          {pipeline.map(({ label, icon: Icon, status, target }, index) => <li key={label} className={`pipeline-stage pipeline-${status}`}>
            <button type="button" className="pipeline-stage-button" onClick={() => jumpTo(target)} aria-label={`View ${label}`}>
              <span className="pipeline-icon"><Icon size={16} /></span><span>{label}</span><small>{status === 'review' ? 'Requires human review' : status}</small>
            </button>{index < pipeline.length - 1 && <ArrowRight className="pipeline-arrow" size={14} />}
          </li>)}
        </ol>
      </section>
      <section className="inspector-processing" aria-label="Recorded processing statuses">
        <div className="processing-title"><Activity size={15} /><h4>Recorded Processing Status</h4></div>
        <span>Incident: {incident.lifecycle.replaceAll('_', ' ')}</span>
        <span>Data quality: {incident.validation_status.replaceAll('_', ' ')}</span>
        <span>Privacy screening: N/A · not exposed in this record</span>
        <span>Fairness screening: N/A · not exposed in this record</span>
        <span>AI analysis: {laya?.status ?? 'N/A'}</span>
        <span>Decision: {decision?.state.replaceAll('_', ' ') ?? 'N/A'}</span>
      </section>
      {/* Incident Header & Actions */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-base font-bold font-mono text-bright">
              {incident.incident_id}
            </span>
            <span className="px-2 py-0.5 rounded text-[11px] font-semibold uppercase tracking-wider bg-slate-800 text-slate-300 border border-slate-700">
              {incident.incident_type.replaceAll('_', ' ')}
            </span>
            <span className="px-2 py-0.5 rounded text-[11px] font-mono text-cyan-300 bg-cyan-950/50 border border-cyan-800/50">
              Zone: {incident.zone.toUpperCase()}
            </span>
            <span
              className={`px-2 py-0.5 rounded text-[11px] font-mono border ${
                incident.validation_status === 'valid'
                  ? 'text-emerald-300 bg-emerald-950/50 border-emerald-800/50'
                  : incident.validation_status === 'soft_flagged'
                    ? 'text-amber-300 bg-amber-950/50 border-amber-800/50'
                    : 'text-red-300 bg-red-950/50 border-red-800/50'
              }`}
              title="Ingestion validation status (quality hint)"
            >
              DQ: {incident.validation_status.replaceAll('_', ' ').toUpperCase()}
            </span>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-400 mt-1 font-mono">
            <span>
              First seen: {new Date(incident.first_seen_simulated).toISOString().substring(11, 19)}{' '}
              UTC
            </span>
            <span>•</span>
            <span className="text-slate-300">Open: {ageLabel}</span>
            <span>•</span>
            <span>Reports: {incident.report_count}</span>
            <span>•</span>
            <span>Sources: {incident.source_ids.join(', ')}</span>
          </div>

          {/* Assigned units — status + rough ETA from dispatch progression */}
          {assignedUnits.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              <span className="text-[10px] font-mono text-slate-500 uppercase tracking-wide">
                Assigned:
              </span>
              {assignedUnits.map((u) => (
                <span
                  key={u.resource_id}
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                    u.status === 'available'
                      ? 'text-slate-300 bg-slate-800 border-slate-700'
                      : u.status === 'assigned'
                        ? 'text-sky-300 bg-sky-950/60 border-sky-800/60'
                        : u.status === 'busy'
                          ? 'text-emerald-300 bg-emerald-950/60 border-emerald-800/60'
                          : 'text-red-300 bg-red-950/60 border-red-800/60'
                  }`}
                  title={u.type}
                >
                  {u.resource_id} · {u.status.replace('_', ' ')}
                </span>
              ))}
            </div>
          )}
          {incident.notes && (
            <div className="text-xs text-slate-400 mt-1 font-mono">
              <span className="text-slate-500">Notes:</span> {incident.notes}
            </div>
          )}

          {/* Vision evidence (evidence, not authority) */}
          <VisionEvidence incidentId={incident.incident_id} vision={incident.vision} />
        </div>

        {/* Human Override Trigger */}
        <span className="text-xs text-slate-400">Incident record and available evidence</span>
      </div>

      {/* Active Override Banner if present */}
      {override && (
        <div className="bg-cyan-950/40 border border-cyan-500/50 rounded-lg p-3 flex flex-col gap-1.5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-cyan-300 font-semibold text-xs">
              <Lock className="w-4 h-4 text-cyan-400" />
              <span>ACTIVE HUMAN OVERRIDE IN EFFECT</span>
            </div>
            <span className="text-[10px] font-mono text-cyan-400">
              Op: {override.operator_id}
            </span>
          </div>
          <div className="text-xs text-slate-300">
            <strong className="text-cyan-200">Override Action:</strong> {override.override_type} •{' '}
            <strong className="text-cyan-200">Justification:</strong> &ldquo;{override.reason}&rdquo;
          </div>
          <div className="text-[11px] font-mono text-slate-400 flex items-center gap-2">
            <span>State before this override: <strong className="text-slate-200">{override.previous_state}</strong> ({override.previous_priority})</span>
          </div>
        </div>
      )}

      {/* ML Triad Predictions Bar */}
      <section id="ml-signals" className="inspector-detail-section bg-slate-950/70 border border-slate-800/80 rounded-lg p-3">
        <div className="inspector-section-heading"><h4>Independent ML Signals</h4><span>Upstream model outputs</span></div>
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-blue-400" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Independent Upstream ML Signals
            </h4>
          </div>
          <span className="text-[10px] text-slate-500 font-mono">Recorded signal data</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {/* Severity Model */}
          <div className="bg-slate-900/90 border border-slate-800/80 rounded-lg p-2.5 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-300">Severity Model</span>
              <span className="text-[9px] font-mono text-slate-500">Version N/A</span>
            </div>
            <div className="my-1.5 flex items-baseline justify-between">
              <span className="text-sm font-bold font-mono text-slate-100">
                {signals?.severity.prediction || 'N/A'}
              </span>
              <span className="text-xs font-mono text-blue-300 font-bold">
                {signals?.severity.confidence !== undefined && signals?.severity.confidence !== null
                  ? `${(signals.severity.confidence * 100).toFixed(1)}% conf`
                  : '--'}
              </span>
            </div>
            <div className="w-full bg-slate-800 h-1 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-500"
                style={{ width: `${(signals?.severity.confidence || 0) * 100}%` }}
              />
            </div>
          </div>

          {/* Traffic Impact Model */}
          <div className="bg-slate-900/90 border border-slate-800/80 rounded-lg p-2.5 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-300">Traffic Congestion</span>
              <span className="text-[9px] font-mono text-slate-500">Version N/A</span>
            </div>
            <div className="my-1.5 flex items-baseline justify-between">
              <span className="text-sm font-bold font-mono text-slate-100">
                {signals?.traffic.predicted_congestion_delta !== undefined &&
                signals?.traffic.predicted_congestion_delta !== null
                  ? `+${signals.traffic.predicted_congestion_delta.toFixed(1)}%`
                  : 'N/A'}
              </span>
              <span className="text-xs font-mono text-cyan-300 font-bold">
                {signals?.traffic.confidence !== undefined && signals?.traffic.confidence !== null
                  ? `${(signals.traffic.confidence * 100).toFixed(1)}% conf`
                  : '--'}
              </span>
            </div>
            <div className="w-full bg-slate-800 h-1 rounded-full overflow-hidden">
              <div
                className="h-full bg-cyan-500"
                style={{ width: `${(signals?.traffic.confidence || 0) * 100}%` }}
              />
            </div>
          </div>

          {/* Anomaly & Data Quality */}
          <div className="bg-slate-900/90 border border-slate-800/80 rounded-lg p-2.5 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-300">Anomaly & Data Quality</span>
              <span className="text-[9px] font-mono text-slate-500">Version N/A</span>
            </div>
            <div className="my-1.5 flex items-baseline justify-between">
              <span className="text-sm font-bold font-mono text-slate-100">
                {!signals ? (
                  <span className="text-slate-400">Unavailable</span>
                ) : signals.data_quality.anomaly ? (
                  <span className="text-amber-400">ANOMALY DETECTED</span>
                ) : (
                  <span className="text-emerald-400">NORMAL DATA</span>
                )}
              </span>
              <span className="text-xs font-mono text-slate-300 font-bold">
                {signals ? `DQ: ${((1 - signals.data_quality.data_quality_score) * 100).toFixed(0)}%` : 'N/A'}
              </span>
            </div>
            <div className="w-full bg-slate-800 h-1 rounded-full overflow-hidden">
              <div
                className={`h-full ${
                  (signals?.data_quality.data_quality_score || 0) > 0.4 ? 'bg-amber-500' : 'bg-emerald-500'
                }`}
                style={{
                  width: `${(1 - (signals?.data_quality.data_quality_score || 0)) * 100}%`,
                }}
              />
            </div>
          </div>
        </div>

        {signals?.data_quality.reasons && signals.data_quality.reasons.length > 0 && (
          <div className="mt-2 text-[11px] font-mono text-amber-300/90 bg-amber-950/30 p-1.5 rounded border border-amber-900/40">
            DQ Reasons: {signals.data_quality.reasons.join(' • ')}
          </div>
        )}
      </section>

      {/* Guardrail Divergence Alert if Policy Overrode Laya */}
      {isDiverged && (
        <div className="bg-amber-950/40 border border-amber-500/60 rounded-lg p-3 flex items-start gap-2.5 shadow-sm">
          <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs">
            <h5 className="font-bold text-amber-200">
              GUARDRAIL DIVERGENCE DETECTED (laya_guardrail_override)
            </h5>
            <p className="text-slate-300 mt-0.5">
              Deterministic policy finalized priority to{' '}
              <strong className="text-bright font-mono">{policyPriority}</strong>, modifying Laya&apos;s
              suggested priority of{' '}
              <strong className="text-amber-300 font-mono">{laya?.suggested_priority}</strong>. Deterministic policy has final authority.
            </p>
          </div>
        </div>
      )}

      {/* Decision Authority Comparison: Laya Advisory vs Final Policy */}
      <div className="decision-authority-grid grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {/* Left: Laya Advisory Proposal */}
        <section id="laya-advisory" className="inspector-detail-section bg-slate-950/80 border border-slate-800 rounded-xl p-3.5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between border-b border-slate-800 pb-2 mb-2.5">
              <div className="flex items-center gap-2">
                <Brain className="w-4 h-4 text-cyan-400" />
                <h4 className="text-xs font-bold text-cyan-300 uppercase tracking-wider">
                  LAYA — AI MODEL PROPOSAL
                </h4>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-800/40">
                  AI RECOMMENDATION — NOT FINAL AUTHORITY
                </span>
                <button
                  onClick={() => setAdvisoryVisible((v) => !v)}
                  className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-slate-700 text-slate-400 hover:text-slate-200 hover:border-slate-500 transition-colors"
                  title="Display filter only — policy authority and audit records are unaffected"
                >
                  {advisoryVisible ? 'HIDE ADVISORY' : 'SHOW ADVISORY'}
                </button>
              </div>
            </div>

            {!advisoryVisible ? (
              <div className="py-6 text-center text-xs text-slate-500 font-mono border border-dashed border-slate-800 rounded-lg">
                Laya advisory display disabled.
                <br />
                Display filter only — final decisions still governed by deterministic policy.
              </div>
            ) : laya ? (
              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Suggested Priority:</span>
                  <span
                    className={`font-mono font-bold px-2 py-0.5 rounded border text-xs ${getPriorityColor(
                      laya.suggested_priority
                    )}`}
                  >
                    {laya.suggested_priority || 'NONE'}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Answer Confidence:</span>
                  <span className="font-mono font-bold text-cyan-300">
                    {laya.answer_confidence_priority !== null &&
                    laya.answer_confidence_priority !== undefined
                      ? `${(laya.answer_confidence_priority * 100).toFixed(1)}%`
                      : 'N/A'}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Status:</span>
                  <span
                    className={`font-mono font-bold px-2 py-0.5 rounded border text-[11px] ${
                      laya.status === 'ok'
                        ? 'text-emerald-300 bg-emerald-950/60 border-emerald-800/60'
                        : laya.status === 'unavailable'
                          ? 'text-red-300 bg-red-950/60 border-red-800/60'
                          : 'text-amber-300 bg-amber-950/60 border-amber-800/60'
                    }`}
                  >
                    laya_{laya.status}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Recommended Resource:</span>
                  <span className="font-mono text-slate-200 capitalize">
                    {laya.recommended_resource_type?.replaceAll('_', ' ') || 'None'}
                  </span>
                </div>

                {Object.keys(laya.distribution || {}).length > 0 && (
                  <div>
                    <span className="text-slate-400 block mb-1">Probability Distribution:</span>
                    <div className="space-y-1">
                      {(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((p) => {
                        const v = laya.distribution[p];
                        if (v === undefined) return null;
                        return (
                          <div key={p} className="flex items-center gap-2">
                            <span className="w-14 text-[10px] text-slate-500 font-mono">{p}</span>
                            <div className="flex-1 bg-slate-800 h-1.5 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-cyan-500"
                                style={{ width: `${Math.min(v, 1) * 100}%` }}
                              />
                            </div>
                            <span className="w-12 text-right text-[10px] font-mono text-slate-300">
                              {(v * 100).toFixed(1)}%
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                  <span>Latency:</span>
                  <span>{laya.latency_ms.toFixed(1)} ms</span>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                  <span>Checkpoint:</span>
                  <span className="text-slate-300 truncate max-w-[150px]" title={laya.checkpoint}>
                    {laya.checkpoint}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                  <span>Router / Device:</span>
                  <span className="text-slate-300">
                    {laya.router_model} @ {laya.device}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                  <span>Guardrail Applied:</span>
                  <span
                    className={
                      laya.guardrail_applied ? 'text-amber-400 font-bold' : 'text-slate-400'
                    }
                  >
                    {laya.guardrail_applied ? 'TRUE' : 'FALSE'}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                  <span>State Hash:</span>
                  <span className="text-slate-500 truncate max-w-[120px]" title={laya.state_hash}>
                    {laya.state_hash.substring(0, 10)}...
                  </span>
                </div>
              </div>
            ) : (
              <div className="py-6 text-center text-xs text-slate-500 font-mono">
                No Laya advisory block recorded
              </div>
            )}
          </div>

          <div className="mt-3 pt-2 border-t border-slate-800/80 text-[10px] text-slate-500 font-mono">
            AI proposal only · deterministic policy remains final authority
          </div>
        </section>

        {/* Right: Deterministic Policy Decision */}
        <section id="policy-decision" className="inspector-detail-section bg-slate-950/80 border border-slate-800 rounded-xl p-3.5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between border-b border-slate-800 pb-2 mb-2.5">
              <div className="flex items-center gap-2">
                <Scale className="w-4 h-4 text-emerald-400" />
                <h4 className="text-xs font-bold text-emerald-300 uppercase tracking-wider">
                  DETERMINISTIC POLICY ENGINE — FINAL AUTHORITY
                </h4>
              </div>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800/40">
                DECIDES
              </span>
            </div>

            {policy ? (
              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Governed Priority:</span>
                  <span
                    className={`font-mono font-bold px-2 py-0.5 rounded border text-xs ${getPriorityColor(
                      policyPriority
                    )}`}
                  >
                    {policyPriority ?? 'NOT SET'}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Decision State:</span>
                  <span
                    className={`font-mono font-bold px-2 py-0.5 rounded border text-xs ${getStateColor(
                      policy.state
                    )}`}
                  >
                    {policy.state}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Final Decision Source:</span>
                  <span className="font-mono text-slate-200">
                    {policy.laya?.final_decision_source ?? 'N/A — not exposed in this record'}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Overall confidence:</span>
                  <span className="font-mono font-bold text-emerald-400">
                    {policy.overall_confidence !== null &&
                    policy.overall_confidence !== undefined
                      ? `${(policy.overall_confidence * 100).toFixed(1)}%`
                      : 'N/A'}
                  </span>
                </div>
                <div className="flex items-center justify-between"><span className="text-slate-400">Minimum confidence threshold:</span><span className="font-mono text-slate-300">N/A — not exposed in this record</span></div>
                <div className="flex items-center justify-between"><span className="text-slate-400">Guardrail:</span><span className="font-mono text-slate-300">{policy.laya ? policy.laya.guardrail_applied ? 'Applied' : 'Not applied' : 'N/A'}</span></div>

                <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                  <span>Policy Version:</span>
                  <span>{policy.policy_version}</span>
                </div>
              </div>
            ) : (
              <div className="py-6 text-center text-xs text-slate-500 font-mono">
                No policy decision reached yet
              </div>
            )}
          </div>

          <div className="mt-3 pt-2 border-t border-slate-800/80 text-[10px] text-slate-500 font-mono">
            Deterministic rule guardrail has final authority
          </div>
        </section>
      </div>

      {/* Decision Lineage (enhancement 3) */}
      {decision && decision.lineage && (
        <div className="bg-slate-950/70 border border-cyan-900/50 rounded-lg p-3">
          <div className="flex items-center gap-1.5 mb-2">
            <FileCheck className="w-3.5 h-3.5 text-cyan-400" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-cyan-300">
              Decision Lineage
            </h4>
            {decision.lineage.clause_id && (
              <span className="ml-auto px-2 py-0.5 rounded text-[10px] font-mono bg-cyan-950 text-cyan-300 border border-cyan-800/60">
                {decision.lineage.clause_id}
              </span>
            )}
          </div>

          <div className="space-y-1.5">
            {decision.lineage.terms.map((term) => (
              <div key={term.label} className="flex items-center gap-2">
                <span className="text-[11px] font-mono text-slate-400 w-36 shrink-0">
                  {term.label}
                </span>
                <div className="flex-1 h-2 bg-slate-900 rounded overflow-hidden">
                  <div
                    className={`h-full rounded ${
                      term.direction === 'positive'
                        ? 'bg-emerald-500/70'
                        : term.direction === 'negative'
                          ? 'bg-red-500/70'
                          : 'bg-slate-600/70'
                    }`}
                    style={{ width: `${Math.round(term.score * 100)}%` }}
                  />
                </div>
                <span className="text-[10px] font-mono text-slate-500 w-16 text-right">
                  {term.score.toFixed(2)}
                </span>
                <span
                  className={`text-[10px] font-mono w-14 text-right ${
                    term.direction === 'positive'
                      ? 'text-emerald-400'
                      : term.direction === 'negative'
                        ? 'text-red-400'
                        : 'text-slate-500'
                  }`}
                >
                  {term.direction}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-2 pt-2 border-t border-slate-800/80 text-[10px] font-mono text-slate-400 break-words">
            {decision.lineage.expression}
          </div>
        </div>
      )}

      {/* Stream Trust (enhancement 1) */}
      {decision?.trust && (
        <div
          className={`bg-slate-950/70 border rounded-lg p-3 ${
            decision.trust.flagged_sources.length > 0
              ? 'border-fuchsia-500/50'
              : 'border-slate-800'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-fuchsia-400" />
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                Stream Trust
              </h4>
            </div>
            <span
              className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded border ${
                decision.trust.mean_veracity < 0.7
                  ? 'bg-fuchsia-950/80 text-fuchsia-300 border-fuchsia-700/60'
                  : 'bg-emerald-950/80 text-emerald-300 border-emerald-700/60'
              }`}
            >
              mean {decision.trust.mean_veracity.toFixed(2)}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(decision.trust.source_scores).map(([src, score]) => {
              const flagged = decision.trust?.flagged_sources.includes(src) ?? false;
              return (
                <span
                  key={src}
                  className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                    flagged
                      ? 'bg-fuchsia-950/70 text-fuchsia-300 border-fuchsia-700/60'
                      : 'bg-slate-900 text-emerald-300 border-slate-700'
                  }`}
                  title={flagged ? 'Flagged — veracity below threshold' : 'Trusted stream'}
                >
                  {src} · {score.toFixed(2)}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Matched Rules & Structured Rationale */}
      {decision && (
        <section id="decision-explanation" className="inspector-detail-section bg-slate-950/70 border border-slate-800/80 rounded-lg p-3">
          <div className="flex items-center gap-1.5 mb-2">
            <FileCheck className="w-3.5 h-3.5 text-cyan-400" />
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Decision Explanation · policy rules and rationale
            </h4>
          </div>

          <div className="space-y-2">
            <div>
              <span className="text-[11px] text-slate-400 block mb-1">Matched Policy Rules:</span>
              <div className="flex flex-wrap gap-1.5">
                {decision.matched_rules && decision.matched_rules.length > 0 ? (
                  decision.matched_rules.map((rule) => (
                    <span
                      key={rule}
                      className="px-2 py-0.5 rounded text-[11px] font-mono bg-slate-900 text-blue-300 border border-slate-700"
                    >
                      {rule}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-slate-500 font-mono">No specific rules matched</span>
                )}
              </div>
            </div>

            <div>
              <span className="text-[11px] text-slate-400 block mb-1">Structured Reasons:</span>
              <ul className="space-y-1">
                {decision.reasons && decision.reasons.length > 0 ? (
                  decision.reasons.map((r, idx) => (
                    <li
                      key={idx}
                      className="text-xs font-mono text-slate-300 flex items-start gap-1.5 bg-slate-900/60 p-1.5 rounded border border-slate-800"
                    >
                      <span className="text-slate-500">•</span>
                      <span>{r}</span>
                    </li>
                  ))
                ) : (
                  <li className="text-xs text-slate-500 font-mono">No structured reasons</li>
                )}
              </ul>
            </div>
          </div>
        </section>
      )}

      <section id="human-review" className={`human-review-section ${reviewRequired ? 'review-required' : ''}`}>
        <div><div className="inspector-section-heading"><h4 id="human-review-heading" tabIndex={-1}>Human Review &amp; Override</h4><span>{reviewStatus}</span></div>
          <p>{decision ? `Policy outcome: ${(policy ?? decision).state.replaceAll('_', ' ')} · AI proposal: ${laya?.suggested_priority ?? 'N/A'} · policy priority: ${policyPriority ?? 'not set'}.` : 'A policy decision has not been recorded for this incident.'}</p>
          {override && <p className="human-review-record">Override by {override.operator_id}: {override.reason} · {new Date(override.timestamp).toLocaleString('en-GB', { timeZone: 'UTC' })} UTC</p>}
          {!canOverrideIncident(incident) && <p>Resolved: overrides are closed.</p>}
          {decision && canOverrideIncident(incident) && !mayDecide && <p id={`${why}-decide`}>{NO_PERMISSION.decide}</p>}
          {canResolveIncident(incident) && !mayResolve && <p id={`${why}-resolve`}>{NO_PERMISSION.resolve}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {decision && canOverrideIncident(incident) && <button type="button" className="override-action disabled:cursor-not-allowed disabled:opacity-50" onClick={onOpenOverrideModal} disabled={!mayDecide} title={mayDecide ? undefined : NO_PERMISSION.decide} aria-describedby={mayDecide ? undefined : `${why}-decide`}><UserCheck size={16} />Open human override</button>}
          {canResolveIncident(incident)
            ? <button type="button" className="override-action disabled:cursor-not-allowed disabled:opacity-50" onClick={onOpenResolveModal} disabled={!mayResolve} title={mayResolve ? undefined : NO_PERMISSION.resolve} aria-describedby={mayResolve ? undefined : `${why}-resolve`}><CheckCircle2 size={16} />Resolve incident</button>
            : <span role="status" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-mono font-semibold bg-emerald-950/70 text-emerald-300 border border-emerald-800/50"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />Resolved</span>}
        </div>
      </section>

      {/* Resource Allocation */}
      {decision && (
        <div className="bg-slate-950/70 border border-slate-800/80 rounded-lg p-3">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
              {dispatch.heading}
            </span>
            <span className="text-[10px] font-mono text-slate-400">
              {dispatch.countLabel}
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            {dispatch.ids.length > 0 ? (
              dispatch.ids.map((id) => (
                <span
                  key={id}
                  className={`px-2.5 py-1 rounded-md text-xs font-mono font-semibold border flex items-center gap-1.5 ${
                    dispatch.current
                      ? 'bg-emerald-950/70 text-emerald-300 border-emerald-800/50'
                      : 'bg-slate-900 text-slate-400 border-slate-700'
                  }`}
                >
                  {dispatch.current && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                  <span>{id}</span>
                </span>
              ))
            ) : (
              <span className="text-xs text-slate-500 font-mono">
                {dispatch.emptyText ??
                  (decision.state === 'CONTENTION_ESCALATION'
                    ? 'Contention Escalation: No resources available in pool'
                    : 'No resources currently assigned to this incident')}
              </span>
            )}
          </div>

          {unitReview && (
            <div className="mt-3 border-t border-slate-800/80 pt-2">
              <p className="text-[10px] font-mono text-slate-400">
                Units considered · at decision time · simulated availability
              </p>
              {unitReview.note && <p className="mt-1 text-xs text-slate-500">{unitReview.note}</p>}
              {unitReview.basis && <p className="mt-1 text-[11px] text-slate-500">{unitReview.basis}</p>}
              {unitReview.substitution && (
                <p className="mt-1 text-[11px] text-amber-400" data-testid="type-substitution">
                  Unit types changed: {unitReview.substitution}
                </p>
              )}
              {unitReview.shortages.map((shortage) => (
                <p key={shortage} className="mt-1 text-xs font-semibold text-amber-400">{shortage}</p>
              ))}
              <ul className="mt-1 space-y-1">
                {unitReview.units.map((unit) => (
                  <li key={unit.resource_id} className="text-xs text-slate-400">
                    <span className={`font-mono font-semibold ${unit.selected ? 'text-emerald-400' : 'text-slate-300'}`}>
                      {unit.resource_id}
                    </span>{' '}
                    {unit.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
