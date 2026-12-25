/**
 * KPI cards (D.7): Open incidents / Units on scene / Auto-approval % /
 * Guardrail holds. Poll-to-poll delta chips (▲/▼) compare against the last
 * LIVE polled snapshot (baselines live in the ops store via noteLivePoll).
 */
import { useEffect, useMemo } from 'react';
import { AlertOctagon, ChevronDown, MapPinned, Truck, Users } from 'lucide-react';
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
    <OpsCard className="pointer-events-auto flex min-h-9 min-w-[122px] flex-1 items-center gap-2 px-2.5 py-1" testid={testid}>
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-blue-600/10 text-blue-600 dark:bg-cyan-500/15 dark:text-cyan-300">
        <Icon className="h-3.5 w-3.5" />
      </span>
      <span className="min-w-0">
        <span className="block truncate font-mono text-[8px] uppercase leading-tight tracking-wider text-slate-500 dark:text-slate-400" title={label}>
          {label}
        </span>
        <span data-testid={`${testid}-value`} className="mt-0.5 block font-mono text-base font-bold leading-none text-slate-900 dark:text-white" title={sub}>
          {value}
        </span>
      </span>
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
    <details className="ops-city-status pointer-events-auto relative z-20 mx-2 my-1 shrink-0">
      <summary aria-label="Show city statistics">
        <MapPinned size={15} /><strong>City status</strong>
        <span>{activeIncidents} incidents · {availableUnits} units available · {deployedUnits} deployed</span>
        {!live && <small>Last known data</small>}
        <ChevronDown className="ops-city-status-chevron" size={15} />
      </summary>
      <div className="pointer-events-none flex w-full flex-wrap gap-1.5 py-1" data-testid="ops-kpis">
        <Card testid="ops-kpi-zones" label="Operational zones" value={String(ZONE_GEO.length)} icon={MapPinned} />
        <Card testid="ops-kpi-open" label="Active incidents" value={String(activeIncidents)} icon={AlertOctagon} sub={live ? 'current feed' : 'last known feed'} />
        <Card testid="ops-kpi-available" label="Available units" value={String(availableUnits)} icon={Users} />
        <Card testid="ops-kpi-deployed" label="Deployed units" value={String(deployedUnits)} icon={Truck} />
      </div>
    </details>
  );
}
