/**
 * KPI cards (D.7): Open incidents / Units on scene / Auto-approval % /
 * Guardrail holds. Poll-to-poll delta chips (▲/▼) compare against the last
 * LIVE polled snapshot (baselines live in the ops store via noteLivePoll).
 */
import { useEffect, useMemo } from 'react';
import { AlertOctagon, MapPinned, Truck, Users } from 'lucide-react';
import { deriveKpis, type OpsKpis, type OpsSnapshot } from './opsData';
import { useOpsStore } from './opsStore';
import { OpsCard } from './opsUi';
import { ZONE_GEO } from '../../data/peshawarZones';

function Card({
  label,
  value,
  sub,
  icon: Icon,
  testid,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: typeof MapPinned;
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
      </div>
    </OpsCard>
  );
}

export function OpsKpiCards({ snapshot, live }: { snapshot: OpsSnapshot; live: boolean }) {
  const kpis = useMemo<OpsKpis>(
    () => deriveKpis(snapshot.incidents, snapshot.decisions, snapshot.resources),
    [snapshot],
  );
  const noteLivePoll = useOpsStore((s) => s.noteLivePoll);

  // live polls only: a stale (disconnected) snapshot never moves the baseline
  useEffect(() => {
    if (live) noteLivePoll(snapshot, kpis);
  }, [noteLivePoll, snapshot, kpis, live]);
  const activeIncidents = snapshot.incidents.filter((incident) => incident.lifecycle !== 'resolved').length;
  const availableUnits = snapshot.resources.filter((resource) => resource.status === 'available').length;
  const deployedUnits = snapshot.resources.filter((resource) => resource.status === 'assigned' || resource.status === 'busy').length;

  return (
    <div className="pointer-events-none absolute left-2 top-14 z-20 flex flex-wrap gap-2" data-testid="ops-kpis">
      <Card testid="ops-kpi-zones" label="Operational zones" value={String(ZONE_GEO.length)} icon={MapPinned} />
      <Card testid="ops-kpi-open" label="Active incidents" value={String(activeIncidents)} icon={AlertOctagon} sub={live ? 'current feed' : 'last known feed'} />
      <Card testid="ops-kpi-available" label="Available units" value={String(availableUnits)} icon={Users} />
      <Card testid="ops-kpi-deployed" label="Deployed units" value={String(deployedUnits)} icon={Truck} />
    </div>
  );
}
