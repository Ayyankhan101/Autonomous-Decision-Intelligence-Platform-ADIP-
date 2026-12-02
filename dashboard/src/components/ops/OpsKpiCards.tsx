/**
 * KPI cards (D.7): Open incidents / Units on scene / Auto-approval % /
 * Guardrail holds. Poll-to-poll delta chips (▲/▼) compare against the last
 * LIVE polled snapshot (baselines live in the ops store via noteLivePoll);
 * replay frames show no deltas (honest: the baseline belongs to the current
 * network poll, not the reconstruction).
 */
import { useEffect, useMemo } from 'react';
import { AlertOctagon, CarFront, ShieldCheck, TrendingDown, TrendingUp, Users } from 'lucide-react';
import { deriveKpis, type KpiDelta, type OpsKpis, type OpsSnapshot } from './opsData';
import { useOpsStore } from './opsStore';
import { OpsCard } from './opsUi';

type Tone = 'good' | 'bad' | 'neutral';

const DELTA_CLS: Record<'up' | 'down', Record<Tone, string>> = {
  up: {
    good: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-400/50',
    bad: 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-400/50',
    neutral: 'bg-slate-500/10 text-slate-500 border-slate-300/60 dark:text-slate-300 dark:border-slate-600',
  },
  down: {
    good: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-400/50',
    bad: 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-400/50',
    neutral: 'bg-slate-500/10 text-slate-500 border-slate-300/60 dark:text-slate-300 dark:border-slate-600',
  },
};

function Delta({ dir, text, tone }: { dir: 'up' | 'down' | 'flat'; text: string; tone: Tone }) {
  if (dir === 'flat') return <span className="font-mono text-[10px] opacity-40">—</span>;
  const Icon = dir === 'up' ? TrendingUp : TrendingDown;
  return (
    <span className={`inline-flex items-center gap-0.5 rounded border px-1 py-0.5 font-mono text-[9px] ${DELTA_CLS[dir][tone]}`}>
      <Icon className="h-3 w-3" />
      {text}
    </span>
  );
}

function pct(v: number | null): string {
  return v == null ? 'N/A' : `${Math.round(v * 100)}%`;
}

function Card({
  label,
  value,
  sub,
  icon: Icon,
  delta,
  testid,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: typeof CarFront;
  delta?: KpiDelta | null;
  testid: string;
}) {
  return (
    <OpsCard className="pointer-events-auto w-36 px-3 py-2.5 md:w-40" testid={testid}>
      <div className="flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-blue-600/10 text-blue-600 dark:bg-cyan-500/15 dark:text-cyan-300">
          <Icon className="h-4 w-4" />
        </span>
        <span className="font-mono text-[9px] uppercase leading-tight tracking-widest text-slate-500 dark:text-slate-400">
          {label}
        </span>
      </div>
      <div className="mt-1 flex items-end justify-between gap-1">
        <div>
          <div data-testid={`${testid}-value`} className="font-mono text-xl font-bold leading-none text-slate-900 dark:text-white">
            {value}
          </div>
          {sub && <div className="mt-0.5 font-mono text-[9px] opacity-50">{sub}</div>}
        </div>
        {delta && <Delta dir={delta.dir} text={delta.text} tone={delta.tone} />}
      </div>
    </OpsCard>
  );
}

export function OpsKpiCards({
  snapshot,
  isReplay,
  offline = false,
}: {
  snapshot: OpsSnapshot;
  isReplay: boolean;
  offline?: boolean;
}) {
  const kpis = useMemo<OpsKpis>(
    () => deriveKpis(snapshot.incidents, snapshot.decisions, snapshot.resources),
    [snapshot],
  );
  const kpiDeltas = useOpsStore((s) => s.kpiDeltas);
  const noteLivePoll = useOpsStore((s) => s.noteLivePoll);

  // live polls only: record baseline + compute deltas; replay frames and the
  // offline demo never touch the poll baseline (demo deltas would be fake)
  useEffect(() => {
    if (!isReplay && !offline) noteLivePoll(snapshot, kpis);
  }, [noteLivePoll, snapshot, kpis, isReplay, offline]);
  const deltas = kpiDeltas;

  return (
    <div className="pointer-events-none absolute left-2 top-14 z-20 flex flex-wrap gap-2" data-testid="ops-kpis">
      <Card testid="ops-kpi-open" label="Open incidents" value={String(kpis.openIncidents)} icon={AlertOctagon} delta={deltas?.open} />
      <Card testid="ops-kpi-units" label="Units on scene" value={String(kpis.unitsOnScene)} icon={Users} delta={deltas?.units} />
      <Card
        testid="ops-kpi-auto"
        label="Auto-approval"
        value={pct(kpis.autoApprovalRate)}
        sub={kpis.autoApprovalRate == null ? 'no decisions' : undefined}
        icon={CarFront}
        delta={deltas?.auto}
      />
      <Card testid="ops-kpi-holds" label="Guardrail holds" value={String(kpis.guardrailHolds)} icon={ShieldCheck} delta={deltas?.holds} />
    </div>
  );
}
