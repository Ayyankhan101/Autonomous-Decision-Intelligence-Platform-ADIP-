import type React from 'react';
import { useState } from 'react';
import { Scale, Leaf, Timer, RefreshCw } from 'lucide-react';
import { api } from '../services/api';
import { useActionToast } from '../hooks/useActionToast';
import { ToastBanner } from './ToastBanner';
import type { PolicyPosition } from '../types/api';

interface PolicySandboxProps {
  position: PolicyPosition;
  objectiveWeights?: Record<string, number>;
  onRefresh: () => void;
}

const POSITIONS: {
  key: PolicyPosition;
  label: string;
  description: string;
  icon: React.ReactNode;
  tone: string;
  weights: Record<string, number>;
}[] = [
  {
    key: 'RESPONSE_TIME',
    label: 'Response Time',
    description: 'Shortest estimated road time. This is the default.',
    icon: <Timer className="w-3.5 h-3.5" />,
    tone: 'sky',
    weights: { response_time: 1.0, equity: 0.0, emissions: 0.0 },
  },
  {
    key: 'EQUITY',
    label: 'Equity',
    description: 'Priority goes up by one step in the zones treated as underserved (north and west)',
    icon: <Scale className="w-3.5 h-3.5" />,
    tone: 'violet',
    weights: { response_time: 0.0, equity: 1.0, emissions: 0.0 },
  },
  {
    key: 'ECO',
    label: 'Eco',
    description: 'Electric units first',
    icon: <Leaf className="w-3.5 h-3.5" />,
    tone: 'emerald',
    weights: { response_time: 0.0, equity: 0.0, emissions: 1.0 },
  },
];

const label = (key: string) => POSITIONS.find((p) => p.key === key)?.label ?? key;

const TONE_BUTTON_ACTIVE: Record<string, string> = {
  sky: 'border-sky-400 bg-sky-950 text-sky-100 shadow-[0_0_10px_rgba(56,189,248,0.25)]',
  violet: 'border-violet-400 bg-violet-950 text-violet-100 shadow-[0_0_10px_rgba(167,139,250,0.25)]',
  emerald:
    'border-emerald-400 bg-emerald-950 text-emerald-100 shadow-[0_0_10px_rgba(52,211,153,0.25)]',
};

const TONE_BUTTON_IDLE =
  'border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-500 hover:text-slate-200';

export const PolicySandbox: React.FC<PolicySandboxProps> = ({
  position,
  objectiveWeights,
  onRefresh,
}) => {
  // pending = operator's unstaged pick; null = follow live position (no effect ref needed)
  const [pending, setPending] = useState<PolicyPosition | null>(null);
  const [reoptimise, setReoptimise] = useState(false);
  const { message, busy: isSubmitting, dismiss, run } = useActionToast(5000);

  const target = pending ?? position;
  const activeDef = POSITIONS.find((p) => p.key === target) ?? POSITIONS[0];
  const weights = objectiveWeights ?? activeDef.weights;

  const handleApply = () =>
    run(async () => {
      const res = await api.policyPosition(target, reoptimise);
      const affected = res.affected_decisions.length;
      setPending(null);
      onRefresh();
      if (res.previous_position === res.position) {
        return { text: `${label(res.position)} is already in use`, type: 'error' as const };
      }
      return `${label(res.position)} is in use now. ${affected} pending decision${
        affected === 1 ? '' : 's'
      } would change, ${res.reoptimised} changed.`;
    });

  return (
    <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4 shadow-md flex flex-col gap-3">
      <ToastBanner message={message} onDismiss={dismiss} />

      <div className="flex items-center justify-between">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-teal-400 animate-pulse" />
          <span>What policy puts first</span>
        </h3>
        <span className="text-xs font-mono text-slate-500">
          In use: <span className="text-teal-300">{label(position)}</span>
        </span>
      </div>

      <p className="text-xs text-slate-500 leading-relaxed">
        A change applies to new decisions only, unless you tick the box below.
      </p>

      <div className="flex flex-col gap-1.5">
        {POSITIONS.map((p) => {
          const isActive = target === p.key;
          const isLive = position === p.key;
          return (
            <button
              key={p.key}
              onClick={() => setPending(p.key === position ? null : p.key)}
              disabled={isSubmitting}
              title={p.description}
              className={`w-full text-left px-2.5 py-2 rounded-lg border text-xs transition-all flex items-center justify-between gap-2 ${
                isActive ? TONE_BUTTON_ACTIVE[p.tone] : TONE_BUTTON_IDLE
              }`}
            >
              <span className="flex items-center gap-1.5 font-semibold">
                {p.icon}
                <span>{p.label}</span>
              </span>
              <span className="text-xs font-mono uppercase tracking-wide opacity-80">
                {isLive ? 'in use' : isActive ? 'selected' : ''}
              </span>
            </button>
          );
        })}
      </div>

      <div className="border-t border-slate-800/80 pt-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs uppercase tracking-wider text-slate-500 font-bold">
            Weights
          </span>
          <span className="text-xs font-mono text-slate-400">
            Time {weights.response_time?.toFixed(1) ?? '0.0'} · Equity{' '}
            {weights.equity?.toFixed(1) ?? '0.0'} · Emissions{' '}
            {weights.emissions?.toFixed(1) ?? '0.0'}
          </span>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={reoptimise}
            onChange={(e) => setReoptimise(e.target.checked)}
            disabled={isSubmitting}
            className="rounded bg-slate-950 border-slate-700 text-teal-600 focus:ring-0"
          />
          <span>
            Also change open incidents{' '}
            <span className="text-slate-500">(chooses units again for decisions that are still pending)</span>
          </span>
        </label>

        <button
          onClick={handleApply}
          disabled={isSubmitting || pending === null}
          className="w-full py-1.5 rounded-lg text-xs font-semibold bg-teal-700 hover:bg-teal-600 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-white flex items-center justify-center gap-1.5 shadow-sm transition-all"
          title={
            pending === null
              ? 'Select a different position to switch'
              : `Switch to ${label(target)}`
          }
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isSubmitting ? 'animate-spin' : ''}`} />
          <span>
            {pending === null
              ? `In use: ${label(position)}`
              : `Switch from ${label(position)} to ${label(target)}`}
          </span>
        </button>
      </div>
    </div>
  );
};
