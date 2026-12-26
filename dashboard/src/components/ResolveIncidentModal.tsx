import type React from 'react';
import { useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { AccessContext, useCan } from '../hooks/useAccess';
import { NO_PERMISSION, signer, withoutForbiddenPrefix } from '../lib/trust';
import { api } from '../services/api';
import { canSubmitResolve, pickFocusTarget, resolveErrorMessage } from '../lib/resolveIncident';
import type { IncidentRecord, ResolveIncidentResponse } from '../types/api';

// Same prefill as OverrideModal.
const DEFAULT_OPERATOR_ID = 'op-dispatcher-07';

// Stable elements that take focus after a successful resolve, in order: the inspector's
// review heading (IncidentInspector), then the page's main landmark (App).
const RESOLVE_FOCUS_FALLBACK_IDS = ['human-review-heading', 'app-main'] as const;

interface ResolveIncidentModalProps {
  incident: IncidentRecord;
  /** The newest decision of the case, if it has one. */
  decisionId?: string;
  onClose: () => void;
  onResolved: (result: ResolveIncidentResponse) => void;
}

/**
 * Confirmation dialog for resolving one incident. Render it only while open (give it
 * `key={incident_id}`): a fresh mount starts with empty fields, so a reopened dialog can
 * never resubmit an earlier reason.
 */
export const ResolveIncidentModal: React.FC<ResolveIncidentModalProps> = ({
  incident,
  decisionId,
  onClose,
  onResolved,
}) => {
  // The server refuses a role that cannot close incidents. This only says so before the click.
  const mayResolve = useCan('resolve');
  // With sign-in on the server signs with the account, whatever the field says, so the field is not offered.
  const signed = signer(useContext(AccessContext)?.access);
  const [operatorId, setOperatorId] = useState(DEFAULT_OPERATOR_ID);
  const who = signed?.username ?? operatorId;
  const [reason, setReason] = useState('');
  // The one on screen when the dialog opened: a decision that came later is one that this person has not read.
  const [seenDecisionId] = useState(decisionId);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const resolvedRef = useRef(false);

  // Operator id is prefilled, so land on the field that still needs input. On close, give
  // focus back to the control that opened the dialog. After a successful resolve that
  // control ("Resolve incident") is replaced once the incident refreshes, so focus goes
  // to a stable element instead of falling to the page body.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    reasonRef.current?.focus();
    return () => {
      const fallbacks = RESOLVE_FOCUS_FALLBACK_IDS.map((id) => document.getElementById(id));
      pickFocusTarget(resolvedRef.current, opener, fallbacks)?.focus();
    };
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && !isSubmitting) {
      onClose();
      return;
    }
    if (e.key !== 'Tab') return;
    // keep Tab inside the dialog while it is modal
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), textarea:not(:disabled)',
    );
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mayResolve || !canSubmitResolve(who, reason, isSubmitting)) return;

    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      const result = await api.resolveIncident(incident.incident_id, {
        operator_id: who.trim(),
        reason: reason.trim(),
        decision_id: seenDecisionId,
      });
      resolvedRef.current = true;
      onResolved(result);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(withoutForbiddenPrefix(resolveErrorMessage(err)));
      reasonRef.current?.focus();
    } finally {
      setIsSubmitting(false);
    }
  };

  const assigned = incident.assigned_resource_ids;

  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fade-in">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="resolve-incident-title"
        onKeyDown={handleKeyDown}
        className="bg-slate-900 border border-slate-700 rounded-xl shadow-2xl max-w-md w-full p-5 relative max-h-[85vh] overflow-y-auto"
      >
        <button
          type="button"
          onClick={onClose}
          disabled={isSubmitting}
          aria-label="Close"
          className="absolute top-4 right-4 text-slate-400 hover:text-bright transition-colors disabled:opacity-40"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2.5 mb-4 border-b border-slate-800 pb-3">
          <div className="p-2 bg-blue-950/80 border border-blue-500/40 rounded-lg text-blue-400">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <h3 id="resolve-incident-title" className="text-sm font-bold text-bright">
              Resolve incident
            </h3>
            <p className="text-xs text-slate-400 font-mono">Incident: {incident.incident_id}</p>
          </div>
        </div>

        <p className="mb-3 text-xs text-slate-300 leading-relaxed">
          Resolving closes this incident and releases its assigned units back to available.
          Your operator ID and reason are recorded in the audit log.
        </p>
        <div className="mb-4 bg-slate-950/60 p-2.5 rounded-lg border border-slate-800 text-xs font-mono text-slate-400">
          Units currently assigned:{' '}
          <strong className="text-slate-200">{assigned.length ? assigned.join(', ') : 'none'}</strong>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="mb-4 p-2.5 rounded-lg bg-red-950/80 border border-red-500/50 text-red-300 text-xs font-mono flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {!mayResolve && (
          <p role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-amber-500/50 bg-amber-950/60 p-2.5 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" aria-hidden />
            {NO_PERMISSION.resolve}
          </p>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          {signed ? (
            <p className="text-xs font-semibold text-slate-300">
              Signed as <span className="font-mono text-slate-100">{signed.label}</span>
            </p>
          ) : (
            <div>
              <label
                htmlFor="resolve-operator-id"
                className="text-xs font-semibold text-slate-300 block mb-1"
              >
                Operator Identifier <span className="text-red-400">*</span>
              </label>
              <input
                id="resolve-operator-id"
                type="text"
                required
                maxLength={120}
                value={operatorId}
                onChange={(e) => setOperatorId(e.target.value)}
                placeholder="e.g. op-commander-01"
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-slate-200 font-mono focus:border-blue-500 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="resolve-reason"
              className="text-xs font-semibold text-slate-300 block mb-1"
            >
              Reason for resolving <span className="text-red-400">*</span>
            </label>
            <textarea
              id="resolve-reason"
              ref={reasonRef}
              required
              maxLength={1000}
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Units confirmed on scene and the situation is under control."
              className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-slate-200 focus:border-blue-500 focus:outline-none placeholder:text-slate-400"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-3.5 py-1.5 rounded-lg text-slate-300 hover:bg-slate-800 border border-slate-700 transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!mayResolve || !canSubmitResolve(who, reason, isSubmitting)}
              className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold transition-all shadow-md shadow-blue-900/40 flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-blue-600"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{isSubmitting ? 'Resolving...' : 'Resolve'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
