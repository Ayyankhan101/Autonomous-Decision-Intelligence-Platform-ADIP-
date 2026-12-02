/**
 * Centered override sheet (D.7): operator id, override type, new priority,
 * basis, reason, live POST /api/overrides/impact preview → tier chip +
 * requires_ack / requires_context_code / requires_break_glass gating;
 * submit POST /api/overrides. Backend unreachable ⇒ honest error text, form
 * still allows local fill (no fake success).
 */
import { useMemo, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import type { OpsSnapshot } from './opsData';
import { Chip } from './opsUi';
import { api } from '../../services/api';
import type { OverrideType, Priority, OverrideContextCode } from '../../types/api';

export interface OverrideDraft {
  operator_id: string;
  decision_id: string;
  override_type: OverrideType;
  reason: string;
  new_priority: Priority | null;
  reason_code?: 'POLICY_CLAUSE' | 'POLICY_GAP' | 'EXTERNAL_CONTEXT' | null;
  context_code?: OverrideContextCode | null;
  break_glass?: boolean;
}

const OVERRIDES: OverrideType[] = [
  'CHANGE_PRIORITY',
  'DISMISS_INCIDENT',
  'OVERRIDE_AUTOMATION_HOLD',
  'ASSIGN_RESOURCES',
  'ESCALATE_TO_HUMAN',
  'MARK_DATA_UNTRUSTED',
];

const inputCls =
  'w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

export function OpsOverrideSheet({
  snapshot,
  onSubmit,
  onClose,
}: {
  snapshot: OpsSnapshot;
  onSubmit?: (draft: OverrideDraft) => Promise<void> | void;
  onClose: () => void;
}) {
  const holds = useMemo(
    () =>
      snapshot.decisions.filter(
        (d) => d.state === 'HOLD_FOR_HUMAN' || d.state === 'CONTENTION_ESCALATION',
      ),
    [snapshot.decisions],
  );
  const targets = holds.length ? holds : snapshot.decisions;

  const [decisionId, setDecisionId] = useState(targets[0]?.decision_id ?? '');
  const [overrideType, setOverrideType] = useState<OverrideType>(
    holds.length ? 'OVERRIDE_AUTOMATION_HOLD' : 'CHANGE_PRIORITY',
  );
  const [newPriority, setNewPriority] = useState<Priority>('HIGH');
  const [basis, setBasis] = useState<'POLICY_CLAUSE' | 'POLICY_GAP' | 'EXTERNAL_CONTEXT'>('POLICY_CLAUSE');
  const [reason, setReason] = useState('');
  const [ctxCode, setCtxCode] = useState('');
  const [ackAck, setAckAck] = useState(false);
  const [ackBreak, setAckBreak] = useState(false);
  const [preview, setPreview] = useState<Awaited<
    ReturnType<typeof api.impactPreview>
  > | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [submitErr, setSubmitErr] = useState<string | null>(null);

  // derived: if the target dropped out of targets (new snapshot), fall back to
  // the first valid one during render — no normalize effect needed.
  const activeDecisionId = targets.some((d) => d.decision_id === decisionId)
    ? decisionId
    : (targets[0]?.decision_id ?? '');

  // preview gates (tier-driven, exactly what the backend asked for)
  const needsPriority = overrideType === 'CHANGE_PRIORITY';
  const needsAck = preview?.requires_ack ?? false;
  const needsCtx = preview?.requires_context_code ?? basis === 'EXTERNAL_CONTEXT';
  const needsBreak = preview?.requires_break_glass ?? false;

  const canSubmit =
    !!activeDecisionId &&
    reason.trim().length >= 8 &&
    (!needsPriority || newPriority != null) &&
    (!needsCtx || ctxCode.trim().length > 0) &&
    (!needsAck || (newPriority === 'HIGH' ? ackAck : ackAck)) &&
    (!needsBreak || ackBreak);

  const runPreview = async () => {
    setPreviewErr(null);
    setPreview(null);
    setAckAck(false);
    setAckBreak(false);
    if (!activeDecisionId) return;
    try {
      setBusy(true);
      const res = await api.impactPreview({
        decision_id: activeDecisionId,
        override_type: overrideType,
        new_priority: needsPriority ? newPriority : null,
      });
      setPreview(res);
    } catch (err) {
      setPreviewErr(`impact preview failed — backend unreachable or rejected: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    setSubmitErr(null);
    try {
      setBusy(true);
      const draft: OverrideDraft = {
        operator_id: 'ops-commander',
        decision_id: activeDecisionId,
        override_type: overrideType,
        reason: reason.trim(),
        new_priority: needsPriority ? newPriority : null,
        reason_code: basis,
        context_code: needsCtx ? (ctxCode.trim() as OverrideContextCode) : null,
        break_glass: needsBreak ? ackBreak : false,
      };
      await (onSubmit ? onSubmit(draft) : api.applyOverride(draft));
      onClose();
    } catch (err) {
      setSubmitErr(
        `override submit failed — backend unreachable or rejected, nothing was applied: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-slate-950/50"
      data-testid="ops-override-sheet"
    >
      <div className="w-[min(480px,92%)] max-h-[92%] overflow-y-auto rounded-lg border border-slate-300 bg-white p-4 shadow-2xl dark:border-slate-700 dark:bg-slate-950">
        <div className="flex items-center gap-2 border-b border-slate-200 pb-2 dark:border-slate-700">
          <ShieldAlert className="h-4 w-4 text-rose-500" />
          <span className="font-mono text-xs uppercase tracking-widest">Operator override</span>
          <button
            onClick={onClose}
            className="ml-auto p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="close override sheet"
          >
            ✕
          </button>
        </div>

        {holds.length === 0 && (
          <p className="mt-3 font-mono text-[10px] text-amber-600 dark:text-amber-400">
            No guardrail-hold decisions in the current bundle — override targets fall back to all decisions.
          </p>
        )}

        <div className="mt-3 grid gap-2.5">
          <label className="grid gap-1">
            <span className="font-mono text-[9px] uppercase tracking-widest text-slate-500">Operator</span>
            <input className={inputCls} value="Ops Commander" disabled data-testid="override-operator" />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1">
              <span className="font-mono text-[9px] uppercase tracking-widest text-slate-500">Decision</span>
              <select
                className={`${inputCls} font-mono`}
                value={activeDecisionId}
                onChange={(e) => setDecisionId(e.target.value)}
                data-testid="override-decision"
              >
                {targets.map((d) => (
                  <option key={d.decision_id} value={d.decision_id}>
                    {d.decision_id} · {d.state} · {d.incident_id}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              <span className="font-mono text-[9px] uppercase tracking-widest text-slate-500">Override type</span>
              <select
                className={inputCls}
                value={overrideType}
                onChange={(e) => {
                  setOverrideType(e.target.value as OverrideType);
                  setPreview(null);
                  setPreviewErr(null);
                }}
                data-testid="override-type"
              >
                {OVERRIDES.map((o) => (
                  <option key={o} value={o}>
                    {o.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {needsPriority && (
            <label className="grid gap-1">
              <span className="font-mono text-[9px] uppercase tracking-widest text-slate-500">New priority</span>
              <select
                className={inputCls}
                value={newPriority}
                onChange={(e) => {
                  setNewPriority(e.target.value as Priority);
                  setPreview(null);
                }}
                data-testid="override-priority"
              >
                <option value="LOW">LOW</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </label>
          )}

          <label className="grid gap-1">
            <span className="font-mono text-[9px] uppercase tracking-widest text-slate-500">Basis</span>
            <select
              className={inputCls}
              value={basis}
              onChange={(e) => setBasis(e.target.value as typeof basis)}
              data-testid="override-basis"
            >
              <option value="POLICY_CLAUSE">Matched policy clause</option>
              <option value="POLICY_GAP">Policy gap</option>
              <option value="EXTERNAL_CONTEXT">External context</option>
            </select>
          </label>

          {needsCtx && (
            <input
              className={inputCls}
              placeholder="context code (required when basis = external context or preview requires)"
              value={ctxCode}
              onChange={(e) => setCtxCode(e.target.value)}
              data-testid="override-context"
            />
          )}

          <label className="grid gap-1">
            <span className="font-mono text-[9px] uppercase tracking-widest text-slate-500">Reason (min 8 chars)</span>
            <textarea
              className={`${inputCls} h-16 resize-none`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Why does human judgment override the guardrail here?"
              data-testid="override-reason"
            />
          </label>

          {needsAck && (
            <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={ackAck} onChange={(e) => setAckAck(e.target.checked)} data-testid="override-ack" />
              I acknowledge the projected impact requires human sign-off
            </label>
          )}
          {needsBreak && (
            <label className="flex items-center gap-2 text-[11px] text-rose-600 dark:text-rose-300">
              <input type="checkbox" checked={ackBreak} onChange={(e) => setAckBreak(e.target.checked)} data-testid="override-ack-break" />
              BREAK-GLASS: emergency access acknowledged — audit entry will be marked irreversible
            </label>
          )}

          <div className="rounded border border-slate-200 p-2 dark:border-slate-700" data-testid="override-impact">
            <div className="flex items-center gap-2">
              <button
                onClick={runPreview}
                disabled={busy || !decisionId}
                className="rounded border border-slate-300 px-2 py-1 font-mono text-[10px] uppercase text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Preview impact
              </button>
              {preview && <Chip tone={preview.tier === 'LOW' ? 'good' : preview.tier === 'HIGH' ? 'bad' : 'warn'}>{`tier ${preview.tier}`}</Chip>}
              {preview && Object.entries(preview.projected ?? {}).length > 0 && (
                <span className="truncate font-mono text-[9px] text-slate-500">
                  {Object.entries(preview.projected)
                    .slice(0, 3)
                    .map(([k, v]) => `${k}=${String(v)}`)
                    .join(', ')}
                </span>
              )}
            </div>
            {preview?.warning && (
              <p className="mt-1 font-mono text-[9px] text-slate-500 dark:text-slate-400">{preview.warning}</p>
            )}
            {previewErr && (
              <p className="mt-1 font-mono text-[9px] text-amber-600 dark:text-amber-400" data-testid="override-preview-error">
                {previewErr}
              </p>
            )}
          </div>

          {submitErr && (
            <p className="font-mono text-[10px] text-rose-600 dark:text-rose-300" data-testid="override-error">
              {submitErr}
            </p>
          )}

          <div className="flex items-center gap-2">
            <button
              onClick={submit}
              disabled={busy || !canSubmit}
              data-testid="override-submit"
              className="flex-1 rounded bg-rose-600 py-2 font-mono text-[11px] uppercase tracking-widest text-white hover:bg-rose-500 disabled:opacity-50"
            >
              {busy ? 'SUBMITTING…' : 'SUBMIT OVERRIDE'}
            </button>
            <button
              onClick={onClose}
              className="rounded border border-slate-300 px-3 py-2 font-mono text-[11px] uppercase text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
