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
import { ruleName } from '../lib/explain';
import { PRIORITY_WORD } from '../lib/history';
import { NO_PERMISSION, signer, withoutForbiddenPrefix } from '../lib/trust';
import { api } from '../services/api';
import { ModalDialog } from './shell/ModalDialog';
import type {
  DecisionRecord,
  ImpactTier,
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

/** The words of the case buttons, so that the form names the button that opened it. */
const ACTIONS: Record<OverrideType, string> = {
  CHANGE_PRIORITY: 'Change the priority',
  ASSIGN_RESOURCES: 'Approve and send a unit',
  DISMISS_INCIDENT: 'Reject and close the case',
  ESCALATE_TO_HUMAN: 'Ask for more verification',
  MARK_DATA_UNTRUSTED: 'Mark the report data as untrusted',
  OVERRIDE_AUTOMATION_HOLD: 'Lift the hold without sending a unit',
};

const CONTEXT_CODE_LABELS: Record<OverrideContextCode, string> = {
  SCENE_REPORT: 'Someone at the scene',
  COMMAND_ORDER: 'An order from a superior',
  ROAD_CONDITION: 'A road problem that the system does not know',
  SENSOR_FAILURE: 'A sensor that failed or sent old data',
  EXTERNAL_AGENCY: 'Another service, such as fire or police',
  OTHER: 'Another source',
};

const TIER_WORD: Record<ImpactTier, string> = {
  LOW: 'Small effect',
  HIGH: 'Check before you sign',
  BREAK_GLASS: 'Lives may be at risk',
};

const FIELD = 'text-xs font-semibold text-slate-300 block mb-1';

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
      setErrorMsg('Enter your operator ID.');
      return;
    }
    if (!basis) {
      setErrorMsg('Choose the rule that you overrule, or one of the two reasons below the rules.');
      return;
    }
    if (!reason.trim()) {
      setErrorMsg('Write your reason.');
      return;
    }
    if (tier === 'BREAK_GLASS' && !breakGlass) {
      setErrorMsg('Lives may be at risk here. Tick the box to confirm that you decide now.');
      return;
    }
    if (tier === 'HIGH' && (!impactAck || !contextCode)) {
      setErrorMsg('Choose where your information comes from, and tick the box to confirm that you read the effect.');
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
          aria-label="Close this form"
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
            <h2 id="override-title" className="text-sm font-bold text-bright">
              Sign your decision
            </h2>
            <p className="text-xs text-slate-400">
              Case {decision.incident_id}, decision {decision.decision_id}
            </p>
          </div>
        </div>

        {errorMsg && (
          <div role="alert" className="mb-4 p-2.5 rounded-lg bg-red-950/80 border border-red-500/50 text-red-300 text-xs flex items-center gap-2">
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
              <label htmlFor="override-operator" className={FIELD}>
                Your operator ID <span className="text-red-400">*</span>
              </label>
              <input
                id="override-operator"
                type="text"
                required
                value={operatorId}
                onChange={(e) => setOperatorId(e.target.value)}
                placeholder="e.g. op-commander-01"
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-slate-200 font-mono focus:border-blue-500 focus:outline-none"
              />
              <span className="text-xs text-slate-400 mt-0.5 block">
                Saved with the decision, so that it shows who signed.
              </span>
            </div>
          )}

          {/* Override Type */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="override-action" className={FIELD}>
                What do you decide? <span className="text-red-400">*</span>
              </label>
              <select
                id="override-action"
                data-autofocus
                value={overrideType}
                onChange={(e) => {
                  const t = e.target.value as OverrideType;
                  setOverrideType(t);
                  if (t === 'CHANGE_PRIORITY') setNewPriority('CRITICAL');
                }}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-slate-200 focus:border-blue-500 focus:outline-none"
              >
                {Object.entries(ACTIONS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            {overrideType === 'CHANGE_PRIORITY' && <div>
              <label htmlFor="override-priority" className={FIELD}>
                New priority
              </label>
              <select
                id="override-priority"
                value={newPriority}
                onChange={(e) => setNewPriority(e.target.value as Priority)}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-slate-200 focus:border-blue-500 focus:outline-none"
              >
                {Object.entries(PRIORITY_WORD).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>}
          </div>

          {/* Clause attribution (enhancement 3). Nothing is preselected: naming the rule is the point. */}
          <div>
            <label htmlFor="override-basis" className={FIELD}>
              Which rule do you overrule? <span className="text-red-400">*</span>
            </label>
            <select
              id="override-basis"
              required
              value={basis}
              onChange={(e) => setBasis(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-slate-200 focus:border-blue-500 focus:outline-none"
            >
              <option value="">Choose a rule or a reason…</option>
              {decision.matched_rules.map((rule) => (
                <option key={rule} value={rule}>
                  {ruleName(rule)}
                </option>
              ))}
              <option value="POLICY_GAP">No rule covers this case</option>
              <option value="EXTERNAL_CONTEXT">I know something that the rules do not</option>
            </select>
            <span className="text-xs text-slate-400 mt-0.5 block">
              {decision.matched_rules.includes(basis) && `Rule ${basis}. `}Your choice is saved in the audit log.
            </span>
          </div>

          {/* What the decision changes, and what the risk tier asks for (enhancement 4) */}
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
                  className={`text-xs font-bold px-1.5 py-0.5 rounded border ${
                    impact.tier === 'BREAK_GLASS'
                      ? 'bg-red-900/80 text-red-300 border-red-500/60'
                      : impact.tier === 'HIGH'
                        ? 'bg-amber-900/70 text-amber-300 border-amber-500/50'
                        : 'bg-slate-900 text-slate-400 border-slate-700'
                  }`}
                >
                  {TIER_WORD[impact.tier]}
                </span>
              </div>
              <p
                className={`text-xs leading-snug ${
                  impact.tier === 'BREAK_GLASS'
                    ? 'text-red-200'
                    : impact.tier === 'HIGH'
                      ? 'text-amber-200'
                      : 'text-slate-400'
                }`}
              >
                {impact.warning.replaceAll('_', ' ')}
              </p>

              {impact.requires_context_code && (
                <div>
                  <label htmlFor="override-context" className="text-xs font-semibold text-amber-300 block mb-1">
                    Where does your information come from? <span className="text-red-400">*</span>
                  </label>
                  <select
                    id="override-context"
                    value={contextCode}
                    onChange={(e) => setContextCode(e.target.value as OverrideContextCode | '')}
                    className="w-full bg-slate-950 border border-amber-500/40 rounded-lg px-2.5 py-2 text-slate-200 focus:border-amber-500 focus:outline-none"
                  >
                    <option value="">Choose a source…</option>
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
                <label className="flex items-start gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={impactAck}
                    onChange={(e) => setImpactAck(e.target.checked)}
                    className="mt-0.5 shrink-0 accent-amber-500"
                  />
                  <span className="text-amber-200">
                    I have read what this changes. My confirmation is saved with my operator ID.
                  </span>
                </label>
              )}

              {impact.requires_break_glass && (
                <label className="flex items-start gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={breakGlass}
                    onChange={(e) => setBreakGlass(e.target.checked)}
                    className="mt-0.5 shrink-0 accent-red-500"
                  />
                  <span className="text-red-200 font-bold">
                    I decide now, because lives may be at risk. I accept that this decision is marked
                    for a review afterwards.
                  </span>
                </label>
              )}
            </div>
          )}

          {/* Justification Reason */}
          <div>
            <label htmlFor="override-reason" className={FIELD}>
              Your reason <span className="text-red-400">*</span>
            </label>
            <textarea
              id="override-reason"
              required
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="For example: the caller confirmed the fire by phone."
              className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-slate-200 focus:border-blue-500 focus:outline-none placeholder:text-slate-400"
            />
            <span className="text-xs text-slate-400 mt-0.5 block">
              Saved in the append-only audit log. A later change to the record would be detected.
            </span>
          </div>

          <p className="bg-slate-950/60 p-2.5 rounded-lg border border-slate-800 text-xs text-slate-400">
            Priority on this record: <strong className="text-slate-200">{PRIORITY_WORD[decision.priority]}</strong>. {decision.override ? 'A person signed it last.' : 'No person has signed it.'} Laya suggested:{' '}
            <strong className="text-cyan-300">{decision.laya?.suggested_priority ? PRIORITY_WORD[decision.laya.suggested_priority] : 'nothing'}</strong>.
          </p>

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
              <span>{isSubmitting ? 'Saving…' : 'Sign decision'}</span>
            </button>
          </div>
        </form>
        </div>
      )}
    </ModalDialog>
  );
};
