import type React from 'react';
import { useState } from 'react';
import {
  Brain,
  Camera,
  ChevronDown,
  ChevronUp,
  Cpu,
  GitBranch,
  History,
  Truck,
} from 'lucide-react';
import type {
  AuditEntry,
  DecisionRecord,
  IncidentRecord,
  NewIds,
  Resource,
} from '../types/api';
import { AuditTrail } from './AuditTrail';
import { FleetPool } from './FleetPool';
import { VisionEvidence } from './VisionEvidence';

type DrawerTab = 'explanation' | 'signals' | 'laya' | 'evidence' | 'resources' | 'history';

interface CommandDrawerProps {
  incident: IncidentRecord | null;
  decision: DecisionRecord | null;
  resources: Resource[];
  auditEntries: AuditEntry[];
  newIds: NewIds;
}

const TABS: { id: DrawerTab; label: string; icon: React.ReactNode }[] = [
  { id: 'explanation', label: 'Explanation', icon: <GitBranch className="h-3 w-3" /> },
  { id: 'signals', label: 'Signals', icon: <Cpu className="h-3 w-3" /> },
  { id: 'laya', label: 'Laya', icon: <Brain className="h-3 w-3" /> },
  { id: 'evidence', label: 'Evidence', icon: <Camera className="h-3 w-3" /> },
  { id: 'resources', label: 'Resources', icon: <Truck className="h-3 w-3" /> },
  { id: 'history', label: 'History', icon: <History className="h-3 w-3" /> },
];

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-slate-800/70 px-3 py-6 text-center font-mono text-[11px] text-slate-500">
      {children}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-lg border border-slate-800/60 bg-slate-950/60 p-3">
      <h4 className="mb-2 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500">
        {title}
      </h4>
      {children}
    </section>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-slate-800/40 py-1 last:border-b-0">
      <span className="text-[10px] font-mono uppercase tracking-wide text-slate-500">{label}</span>
      <span className="min-w-0 break-words text-right font-mono text-[11px] text-slate-200">
        {value ?? '—'}
      </span>
    </div>
  );
}

function num(value: number | null | undefined, digits = 2): string {
  return typeof value === 'number' ? value.toFixed(digits) : '—';
}

export const CommandDrawer: React.FC<CommandDrawerProps> = ({
  incident,
  decision,
  resources,
  auditEntries,
  newIds,
}) => {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<DrawerTab>('explanation');

  const incidentAudit = incident
    ? auditEntries.filter((e) => e.incident_id === incident.incident_id)
    : [];

  const renderContent = () => {
    if (!incident) {
      return <Empty>Select an incident to open its decision trace.</Empty>;
    }

    if (tab === 'explanation') {
      if (!decision) {
        return <Empty>No decision has been emitted for this incident yet.</Empty>;
      }
      return (
        <div className="grid gap-3 xl:grid-cols-2">
          <Section title="Why this decision">
            <ul className="space-y-1">
              {decision.reasons.length === 0 ? (
                <li className="text-[11px] text-slate-500">No rationale recorded.</li>
              ) : (
                decision.reasons.map((reason, i) => (
                  <li key={i} className="flex items-start gap-1.5 text-[11px] text-slate-300">
                    <span className="mt-0.5 text-emerald-600">•</span>
                    <span>{reason}</span>
                  </li>
                ))
              )}
            </ul>
          </Section>

          <Section title="Decision lineage">
            {decision.lineage ? (
              <div className="space-y-2">
                <code className="block rounded border border-slate-800/60 bg-white/70 px-2 py-1 text-[10px] text-slate-700">
                  {decision.lineage.expression}
                </code>
                {decision.lineage.clause_id && (
                  <span className="inline-block rounded border border-cyan-500/30 bg-cyan-950/60 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                    {decision.lineage.clause_id}
                  </span>
                )}
                <div className="space-y-1">
                  {decision.lineage.terms.map((term) => (
                    <div
                      key={term.label}
                      className="flex items-center justify-between gap-2 text-[11px]"
                    >
                      <span className="min-w-0 truncate text-slate-400">{term.label}</span>
                      <span
                        className={`font-mono ${
                          term.direction === 'positive'
                            ? 'text-emerald-600'
                            : term.direction === 'negative'
                              ? 'text-rose-500'
                              : 'text-slate-500'
                        }`}
                      >
                        {term.score.toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">No lineage block on this decision.</p>
            )}
          </Section>

          <Section title="Matched policy rules">
            {decision.matched_rules.length === 0 ? (
              <p className="text-[11px] text-slate-500">No rules matched.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {decision.matched_rules.map((rule) => (
                  <span
                    key={rule}
                    className="rounded border border-slate-800/60 bg-white/70 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300"
                  >
                    {rule}
                  </span>
                ))}
              </div>
            )}
          </Section>

          <Section title="Governed outcome">
            <Field label="State" value={decision.state} />
            <Field label="Priority" value={decision.priority} />
            <Field label="Policy" value={`${decision.policy_id} · ${decision.policy_version}`} />
            <Field label="Position" value={decision.policy_position ?? '—'} />
            <Field label="Overall confidence" value={num(decision.overall_confidence)} />
            <Field label="Decision time" value={decision.decision_time_simulated} />
            <Field label="Dry run" value={decision.dry_run ? 'yes' : 'no'} />
          </Section>
        </div>
      );
    }

    if (tab === 'signals') {
      if (!decision) {
        return <Empty>No signals available until a decision is emitted.</Empty>;
      }
      const { signals } = decision;
      return (
        <div className="grid gap-3 xl:grid-cols-2">
          <Section title="Upstream model signals">
            <Field label="Severity" value={signals.severity.prediction ?? signals.severity.status} />
            <Field label="Severity confidence" value={num(signals.severity.confidence)} />
            <Field
              label="Traffic congestion Δ"
              value={
                typeof signals.traffic.predicted_congestion_delta === 'number'
                  ? signals.traffic.predicted_congestion_delta.toFixed(2)
                  : '—'
              }
            />
            <Field label="Traffic confidence" value={num(signals.traffic.confidence)} />
            <Field label="Data quality" value={num(signals.data_quality.data_quality_score)} />
            <Field label="Situational anomaly" value={signals.situational_anomaly ? 'yes' : 'no'} />
          </Section>

          <Section title="Confidence & data quality">
            <Field label="Overall confidence" value={num(decision.overall_confidence)} />
            <Field label="Laya answer confidence" value={num(decision.laya_answer_confidence)} />
            <Field label="DQ anomaly" value={signals.data_quality.anomaly ? 'yes' : 'no'} />
            <Field
              label="DQ reasons"
              value={
                signals.data_quality.reasons.length > 0
                  ? signals.data_quality.reasons.join('; ')
                  : 'none'
              }
            />
            <Field
              label="Anomaly reasons"
              value={
                signals.anomaly && signals.anomaly.reasons.length > 0
                  ? signals.anomaly.reasons.join('; ')
                  : 'none'
              }
            />
          </Section>

          <Section title="Stream trust">
            {decision.trust ? (
              <>
                <Field label="Mean veracity" value={num(decision.trust.mean_veracity)} />
                <Field
                  label="Flagged sources"
                  value={
                    decision.trust.flagged_sources.length > 0
                      ? decision.trust.flagged_sources.join(', ')
                      : 'none'
                  }
                />
                {Object.entries(decision.trust.source_scores).map(([source, score]) => (
                  <Field key={source} label={source} value={num(score)} />
                ))}
              </>
            ) : (
              <p className="text-[11px] text-slate-500">No trust snapshot on this decision.</p>
            )}
          </Section>
        </div>
      );
    }

    if (tab === 'laya') {
      const laya = decision?.laya;
      if (!laya) {
        return <Empty>No Laya advisory block is attached to this decision.</Empty>;
      }
      return (
        <div className="grid gap-3 xl:grid-cols-2">
          <Section title="Advisory">
            <Field label="Status" value={laya.status} />
            <Field label="Checkpoint" value={laya.checkpoint} />
            <Field label="Router model" value={laya.router_model} />
            <Field label="Suggested priority" value={laya.suggested_priority ?? '—'} />
            <Field
              label="Needs human review"
              value={
                laya.suggested_needs_human_review == null
                  ? '—'
                  : laya.suggested_needs_human_review
                    ? 'yes'
                    : 'no'
              }
            />
            <Field
              label="Recommended resource"
              value={laya.recommended_resource_type ?? '—'}
            />
          </Section>
          <Section title="Runtime">
            <Field label="Answer confidence" value={num(laya.answer_confidence_priority)} />
            <Field label="Latency" value={`${laya.latency_ms} ms`} />
            <Field label="Guardrail applied" value={laya.guardrail_applied ? 'yes' : 'no'} />
            <Field label="Final source" value={laya.final_decision_source} />
            <Field label="State hash" value={laya.state_hash.slice(0, 16)} />
            <Field label="Questions hash" value={laya.questions_hash.slice(0, 16)} />
          </Section>
        </div>
      );
    }

    if (tab === 'evidence') {
      return (
        <div className="grid gap-3 xl:grid-cols-2">
          <Section title="Incident evidence">
            <Field label="Incident" value={incident.incident_id} />
            <Field label="Type" value={incident.incident_type.replaceAll('_', ' ')} />
            <Field label="Zone" value={incident.zone} />
            <Field label="Validation" value={incident.validation_status} />
            <Field label="Reports" value={incident.report_count} />
            <Field
              label="Sources"
              value={incident.source_ids.length > 0 ? incident.source_ids.join(', ') : '—'}
            />
            <Field label="Notes" value={incident.notes ?? '—'} />
          </Section>
          <Section title="Vision evidence">
            <VisionEvidence incidentId={incident.incident_id} vision={incident.vision} />
          </Section>
        </div>
      );
    }

    if (tab === 'resources') {
      return (
        <div className="space-y-3">
          <div className="grid gap-3 xl:grid-cols-2">
            <Section title="Allocation">
              <Field
                label="Assigned"
                value={
                  decision && decision.assigned_resource_ids.length > 0
                    ? decision.assigned_resource_ids.join(', ')
                    : 'none'
                }
              />
              <Field
                label="Available at decision"
                value={
                  decision && decision.available_resource_ids.length > 0
                    ? decision.available_resource_ids.join(', ')
                    : '—'
                }
              />
              <Field
                label="Recommended types"
                value={
                  decision && decision.recommended_resources.length > 0
                    ? decision.recommended_resources.join(', ')
                    : '—'
                }
              />
            </Section>
            <Section title="Fleet state">
              <Field
                label="Assigned units"
                value={resources.filter((r) => r.status === 'assigned').length}
              />
              <Field
                label="Available units"
                value={resources.filter((r) => r.status === 'available').length}
              />
              <Field
                label="Busy / offline"
                value={
                  resources.filter((r) => r.status === 'busy' || r.status === 'offline').length
                }
              />
            </Section>
          </div>
          <FleetPool resources={resources} />
        </div>
      );
    }

    return (
      <div className="space-y-2">
        {incidentAudit.length === 0 ? (
          <Empty>No audit entries recorded for this incident yet.</Empty>
        ) : (
          <AuditTrail entries={incidentAudit} newIds={newIds} />
        )}
      </div>
    );
  };

  return (
    <div className="overflow-hidden rounded-xl border border-slate-800/60 bg-white/90 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/60 px-3 py-1.5">
        <button
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-2 text-left"
          title={open ? 'Collapse decision trace' : 'Expand decision trace'}
        >
          <span className="rounded-md border border-slate-800/60 bg-slate-950/60 p-1 text-slate-500">
            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </span>
          <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-slate-700">
            Decision trace
          </span>
          <span className="font-mono text-[10px] text-slate-500">
            {incident ? incident.incident_id : 'no incident selected'}
          </span>
        </button>

        {open && (
          <div className="flex flex-wrap items-center gap-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1 rounded-md px-2 py-1 font-mono text-[10px] transition-colors ${
                  tab === t.id
                    ? 'bg-emerald-600 font-semibold text-white'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {open && (
        <div className="max-h-[320px] overflow-y-auto p-3">{renderContent()}</div>
      )}
    </div>
  );
};
