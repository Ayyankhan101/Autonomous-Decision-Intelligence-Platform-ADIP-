import type React from 'react';
import { useContext, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Flame,
  Lock,
  UserCheck,
  X,
} from 'lucide-react';
import { AccessContext, useCan } from '../hooks/useAccess';
import { NO_PERMISSION, signer, withoutForbiddenPrefix } from '../lib/trust';
import { api } from '../services/api';
import { ModalDialog } from './shell/ModalDialog';
import type {
  DecisionRecord,
  ImpactPreviewResponse,
  OverrideContextCode,
  OverrideType,
  Priority,
} from '../types/api';

interface OverrideModalProps {
  /** The decision this form was opened for. It must not follow the selection. Null while closed. */
  decision: DecisionRecord | null;
  /** The action chosen before the dialog opened. The operator can still change it. */
  initialType?: OverrideType;
  /** Why the form can no longer be signed. The text stays, so that the operator can copy it. */
  blocked?: string | null;
  onClose: () => void;
  onSuccess: () => void;
}

const CONTEXT_CODE_LABELS: Record<OverrideContextCode, string> = {
  SCENE_REPORT: 'On-scene report / field observer',
  COMMAND_ORDER: 'Command order from superior',
  ROAD_CONDITION: 'Road condition not in model (e.g. unmapped blockage)',
  SENSOR_FAILURE: 'Sensor failure / stale telemetry',
  EXTERNAL_AGENCY: 'External agency coordination (fire/police liaison)',
  OTHER: 'Other external context',
};

export const OverrideModal: React.FC<OverrideModalProps> = ({
  decision,
  initialType = 'CHANGE_PRIORITY',
  blocked = null,
  onClose,
  onSuccess,
}) => {
  const decisionId = decision?.decision_id ?? null;
  // The server refuses a signature from a role that cannot decide. This only says so before the click.
  const mayDecide = useCan('decide');
  const lock = blocked ?? (mayDecide ? null : NO_PERMISSION.decide);
  // With sign-in on the server signs with the account, whatever the field says, so the field is not offered.
  const signed = signer(useContext(AccessContext)?.access);
  const [operatorId, setOperatorId] = useState('op-dispatcher-07');
  const [overrideType, setOverrideType] = useState<OverrideType>(initialType);
  const [newPriority, setNewPriority] = useState<Priority>('CRITICAL');
  const [reason, setReason] = useState('');
  const [basis, setBasis] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [impact, setImpact] = useState<ImpactPreviewResponse | null>(null);
  const [impactAck, setImpactAck] = useState(false);
  const [contextCode, setContextCode] = useState<OverrideContextCode | ''>('');
  const [breakGlass, setBreakGlass] = useState(false);

  // enhancement 4: live risk preview — read-only dry run before submit
  useEffect(() => {
    if (!decisionId) return;
    let stale = false;
    api
      .impactPreview({
        decision_id: decisionId,
        override_type: overrideType,
        new_priority: overrideType === 'CHANGE_PRIORITY' ? newPriority : null,
      })
      .then((res) => {
        if (!stale) setImpact(res);
      })
      .catch(() => {
        if (!stale) setImpact(null);
      });
    return () => {
      stale = true;
    };
  }, [decisionId, overrideType, newPriority]);

  const tier = impact?.tier ?? null;
  // reset acknowledgments when the risk tier changes (render-phase adjustment)
  const [prevTier, setPrevTier] = useState<string | null>(tier);
  if (prevTier !== tier) {
    setPrevTier(tier);
    setImpactAck(false);
    setContextCode('');
    setBreakGlass(false);
  }
  // clear the entered payload when the form closes or changes its decision, so that it can never be
  // submitted for another one
  const [prevDecisionId, setPrevDecisionId] = useState(decisionId);
  if (prevDecisionId !== decisionId) {
    setPrevDecisionId(decisionId);
    setOverrideType(initialType);
    setNewPriority('CRITICAL');
    setReason('');
    setBasis('');
    setImpact(null);
    setImpactAck(false);
    setContextCode('');
    setBreakGlass(false);
    setErrorMsg(null);
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lock || !decision) return;
    if (!signed && !operatorId.trim()) {
      setErrorMsg('Operator ID is required');
      return;
    }
    if (!basis) {
      setErrorMsg(
        'Override basis is required: cite the policy clause you are overriding, or mark a policy gap / external context',
      );
      return;
    }
    if (!reason.trim()) {
      setErrorMsg('Justification reason is required');
      return;
    }
    if (tier === 'BREAK_GLASS' && !breakGlass) {
      setErrorMsg(
        'BREAK-GLASS life-safety override requires explicit emergency acknowledgment (enhancement 4)',
      );
      return;
    }
    if (tier === 'HIGH' && (!impactAck || !contextCode)) {
      setErrorMsg(
        'HIGH-risk override requires impact acknowledgment and a context code (enhancement 4)',
      );
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);

    const isClause =
      basis !== 'POLICY_GAP' &&
      basis !== 'EXTERNAL_CONTEXT' &&
      decision.matched_rules.includes(basis);

    try {
      await api.applyOverride({
        operator_id: signed?.username ?? operatorId.trim(),
        decision_id: decision.decision_id,
        override_type: overrideType,
        reason: reason.trim(),
        new_priority: overrideType === 'CHANGE_PRIORITY' ? newPriority : null,
        cited_clause: isClause ? basis : null,
        reason_code: isClause
          ? 'POLICY_CLAUSE'
          : basis === 'POLICY_GAP'
            ? 'POLICY_GAP'
            : 'EXTERNAL_CONTEXT',
        impact_ack: impactAck,
        context_code: contextCode || null,
        break_glass: breakGlass,
      });

      onSuccess();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(withoutForbiddenPrefix(err instanceof Error ? err.message : String(err)));
    } finally {
      setIsSubmitting(false);
    }
  };

  // The native dialog keeps the focus inside, makes the page behind it inert and closes on Escape. It stays in the page
  // while closed, so that the focus can go back to the button that opened it. Nothing closes it while a signature is sent,
  // and a click outside does not close it, so that the typed reason is not lost by a slip.
  return (
    <ModalDialog open={decision !== null} titleId="override-title" onClose={onClose} locked={isSubmitting} backdropCloses={false} className="sh-bare">
      {decision && (
        <div className="bg-slate-900 border border-slate-700 rounded-xl shadow-2xl max-w-lg w-full p-5 relative max-h-[85vh] overflow-y-auto">
        <button
          onClick={onClose}
          disabled={isSubmitting}
          aria-label="Close override dialog"
          className="absolute top-4 right-4 text-slate-400 hover:text-bright transition-colors disabled:cursor-not-allowed disabled:opacity-50"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Modal Header */}
        <div className="flex items-center gap-2.5 mb-4 border-b border-slate-800 pb-3 pr-10">
          <div className="p-2 bg-blue-950/80 border border-blue-500/40 rounded-lg text-blue-400">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 id="override-title" className="text-sm font-bold text-bright">
                Apply Human Override
              </h2>
              <span className="text-xs font-bold font-mono px-1.5 py-0.5 rounded bg-blue-950 text-blue-300 border border-blue-800/40">
                Zero-trust friction
              </span>
            </div>
            <p className="text-xs text-slate-400 font-mono">
              Target Decision: {decision.decision_id} (Incident: {decision.incident_id})
            </p>
          </div>
        </div>

        {errorMsg && (
          <div className="mb-4 p-2.5 rounded-lg bg-red-950/80 border border-red-500/50 text-red-300 text-xs font-mono flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          {/* Operator ID */}
          {signed ? (
            <p className="text-xs font-semibold text-slate-300">
              Signed as <span className="font-mono text-slate-100">{signed.label}</span>
            </p>
          ) : (
            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">
                Operator Identifier <span className="text-red-400">*</span>
              </label>
              <input
                type="text"
                required
                value={operatorId}
                onChange={(e) => setOperatorId(e.target.value)}
                placeholder="e.g. op-commander-01"
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-slate-200 font-mono focus:border-blue-500 focus:outline-none"
              />
              <span className="text-xs text-slate-400 mt-0.5 block">
                Operator ID must be a non-empty string. System reserves &apos;system&apos;.
              </span>
            </div>
          )}

          {/* Override Type */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">
                Override Action <span className="text-red-400">*</span>
              </label>
              <select
                data-autofocus
                value={overrideType}
                onChange={(e) => {
                  const t = e.target.value as OverrideType;
                  setOverrideType(t);
                  if (t === 'CHANGE_PRIORITY') setNewPriority('CRITICAL');
                }}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-slate-200 focus:border-blue-500 focus:outline-none"
              >
                <option value="CHANGE_PRIORITY">CHANGE PRIORITY</option>
                <option value="ASSIGN_RESOURCES">ASSIGN RESOURCES</option>
                <option value="DISMISS_INCIDENT">DISMISS INCIDENT</option>
                <option value="ESCALATE_TO_HUMAN">ESCALATE TO HUMAN</option>
                <option value="MARK_DATA_UNTRUSTED">MARK DATA UNTRUSTED</option>
                <option value="OVERRIDE_AUTOMATION_HOLD">OVERRIDE AUTOMATION HOLD</option>
              </select>
            </div>

            {overrideType === 'CHANGE_PRIORITY' && <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">
                New Governed Priority
              </label>
              <select
                value={newPriority}
                onChange={(e) => setNewPriority(e.target.value as Priority)}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-slate-200 focus:border-blue-500 focus:outline-none uppercase font-mono"
              >
                <option value="CRITICAL">CRITICAL</option>
                <option value="HIGH">HIGH</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="LOW">LOW</option>
              </select>
            </div>}
          </div>

          {/* Override Basis (enhancement 3: clause attribution) */}
          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1">
              Override Basis <span className="text-red-400">*</span>
            </label>
            <select
              required
              value={basis}
              onChange={(e) => setBasis(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-slate-200 font-mono focus:border-blue-500 focus:outline-none"
            >
              <option value="">Select the clause you are overriding…</option>
              {decision.matched_rules.map((rule) => (
                <option key={rule} value={rule}>
                  Cite clause: {rule}
                </option>
              ))}
              <option value="POLICY_GAP">Policy gap / incomplete policy</option>
              <option value="EXTERNAL_CONTEXT">External context not in policy</option>
            </select>
            <span className="text-xs text-slate-400 mt-0.5 block">
              Cited clause and reason code are written to the append-only audit log.
            </span>
          </div>

          {/* Impact preview (enhancement 4: zero-trust friction) */}
          {impact && (
            <div
              className={`p-2.5 rounded-lg border space-y-2 ${
                impact.tier === 'BREAK_GLASS'
                  ? 'bg-red-950/70 border-red-500/60'
                  : impact.tier === 'HIGH'
                    ? 'bg-amber-950/60 border-amber-500/50'
                    : 'bg-slate-950/60 border-slate-800'
              }`}
            >
              <div className="flex items-center gap-2">
                {impact.tier === 'BREAK_GLASS' ? (
                  <Flame className="w-4 h-4 shrink-0 text-red-400" />
                ) : (
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 ${
                      impact.tier === 'HIGH' ? 'text-amber-400' : 'text-slate-400'
                    }`}
                  />
                )}
                <span
                  className={`text-xs font-mono font-bold px-1.5 py-0.5 rounded border uppercase tracking-wide ${
                    impact.tier === 'BREAK_GLASS'
                      ? 'bg-red-900/80 text-red-300 border-red-500/60'
                      : impact.tier === 'HIGH'
                        ? 'bg-amber-900/70 text-amber-300 border-amber-500/50'
                        : 'bg-slate-900 text-slate-400 border-slate-700'
                  }`}
                >
                  {impact.tier} RISK
                </span>
              </div>
              <p
                className={`text-xs font-mono leading-snug ${
                  impact.tier === 'BREAK_GLASS'
                    ? 'text-red-200'
                    : impact.tier === 'HIGH'
                      ? 'text-amber-200'
                      : 'text-slate-400'
                }`}
              >
                {impact.warning}
              </p>

              {impact.requires_context_code && (
                <div>
                  <label className="text-xs font-semibold text-amber-300 block mb-1">
                    External Context Code <span className="text-red-400">*</span>
                  </label>
                  <select
                    value={contextCode}
                    onChange={(e) => setContextCode(e.target.value as OverrideContextCode | '')}
                    className="w-full bg-slate-950 border border-amber-500/40 rounded-lg px-2.5 py-2 text-slate-200 font-mono focus:border-amber-500 focus:outline-none"
                  >
                    <option value="">Select the external context justifying this override…</option>
                    {(
                      Object.entries(CONTEXT_CODE_LABELS) as [OverrideContextCode, string][]
                    ).map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {impact.requires_ack && (
                <label className="flex items-start gap-2 text-xs font-mono cursor-pointer">
                  <input
                    type="checkbox"
                    checked={impactAck}
                    onChange={(e) => setImpactAck(e.target.checked)}
                    className="mt-0.5 shrink-0 accent-amber-500"
                  />
                  <span className="text-amber-200">
                    I acknowledge the projected impact of this override (stored in the
                    append-only audit log with my operator identity).
                  </span>
                </label>
              )}

              {impact.requires_break_glass && (
                <label className="flex items-start gap-2 text-xs font-mono cursor-pointer">
                  <input
                    type="checkbox"
                    checked={breakGlass}
                    onChange={(e) => setBreakGlass(e.target.checked)}
                    className="mt-0.5 shrink-0 accent-red-500"
                  />
                  <span className="text-red-200 font-bold">
                    BREAK-GLASS: life-safety override — authorize immediate action, accept
                    mandatory post-event review (flagged in audit).
                  </span>
                </label>
              )}
            </div>
          )}

          {/* Justification Reason */}
          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-1">
              Structured Justification & Rationale <span className="text-red-400">*</span>
            </label>
            <textarea
              required
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Provide verifiable situational context justifying this human override (e.g., on-scene report confirms hazmat leak)..."
              className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-slate-200 focus:border-blue-500 focus:outline-none placeholder:text-slate-400"
            />
            <span className="text-xs text-slate-400 mt-0.5 block">
              Written to the append-only audit log with a cryptographic entry hash. A later change to the record would be detected.
            </span>
          </div>

          {/* Automated Context Baseline */}
          <div className="bg-slate-950/60 p-2.5 rounded-lg border border-slate-800 text-xs font-mono text-slate-400">
            {decision.override ? 'Current record, signed by a person' : 'Current automated baseline'}: <strong className="text-slate-200">{decision.priority}</strong> ({decision.state}) • Laya proposed: <strong className="text-cyan-300">{decision.laya?.suggested_priority || 'N/A'}</strong>
          </div>

          {lock && !isSubmitting && (
            <p role="alert" className="flex items-start gap-2 rounded-lg border border-amber-500/50 bg-amber-950/60 p-2.5 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" aria-hidden />
              {lock}
            </p>
          )}

          {/* Modal Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-3.5 py-1.5 rounded-lg text-slate-300 hover:bg-slate-800 border border-slate-700 transition-colors disabled:cursor-not-allowed disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !!lock}
              className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold transition-all shadow-md shadow-blue-900/40 flex items-center gap-1.5 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <UserCheck className="w-4 h-4" />
              <span>{isSubmitting ? 'Recording...' : 'Authorize & Sign Override'}</span>
            </button>
          </div>
        </form>
        </div>
      )}
    </ModalDialog>
  );
};
