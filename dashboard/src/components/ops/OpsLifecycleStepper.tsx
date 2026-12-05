/**
 * Bottom-left lifecycle stepper (D.7): 6 nodes for the selected / latest open
 * incident; connectors between; first_seen under "Detected", latest under the
 * current stage; cycle-next-open button.
 */
import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react';
import { useState } from 'react';
import type { IncidentRecord } from '../../types/api';
import { LIFECYCLE_STAGES, lifecycleIndex, type OpsSnapshot } from './opsData';
import { useOpsStore } from './opsStore';
import { Chip } from './opsUi';

function fmt(iso: string | null | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '—' : new Date(t).toISOString().slice(11, 16);
}

export function OpsLifecycleStepper({ snapshot }: { snapshot: OpsSnapshot }) {
  const [collapsed, setCollapsed] = useState(true);
  const selection = useOpsStore((s) => s.selection);
  const select = useOpsStore((s) => s.select);

  const selectedInc = selection?.kind === 'incident'
    ? snapshot.incidents.find((i) => i.incident_id === selection.id)
    : null;

  const inc: IncidentRecord | null =
    selectedInc ??
    // latest open incident (first in bundle order that isn't resolved)
    snapshot.incidents.find((i) => i.lifecycle !== 'resolved') ??
    null;
  if (!inc) return null;

  const cur = lifecycleIndex(inc.lifecycle);
  const openList = snapshot.incidents.filter((i) => i.lifecycle !== 'resolved');
  const cycleNext = () => {
    if (openList.length === 0) return;
    const idx = openList.findIndex((i) => i.incident_id === inc.incident_id);
    const next = openList[(idx + 1 + openList.length) % openList.length];
    select({ kind: 'incident', id: next.incident_id });
  };

  return (
    <div
      className="pointer-events-auto absolute bottom-3 left-2 z-20 max-w-[42%] rounded-lg border border-slate-300/60 bg-white/75 p-2 shadow-lg backdrop-blur dark:border-slate-600/70 dark:bg-slate-900/65"
      data-testid="ops-stepper"
    >
      <div className="mb-2 flex items-center gap-2">
        <span className="font-mono text-[9px] uppercase tracking-widest text-slate-500 dark:text-slate-400">
          Lifecycle · {inc.incident_id}
        </span>
        <Chip tone="info" className="ml-auto">{LIFECYCLE_STAGES[cur].replace(/_/g, ' ')}</Chip>
        {openList.length > 1 && (
          <button
            onClick={cycleNext}
            data-testid="ops-stepper-cycle"
            title="cycle next open incident"
            className="flex items-center gap-0.5 rounded border border-slate-300 px-1.5 py-0.5 font-mono text-[9px] text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            next <ChevronRight className="h-3 w-3" />
          </button>
        )}
        <button
          type="button"
          onClick={() => setCollapsed((value) => !value)}
          className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          aria-label={collapsed ? 'Expand incident lifecycle' : 'Collapse incident lifecycle'}
          aria-expanded={!collapsed}
        >
          {collapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
      </div>
      {!collapsed && <div className="flex items-center" data-testid="ops-stepper-track">
        {LIFECYCLE_STAGES.map((s, i) => {
          const done = i < cur;
          const active = i === cur;
          const node =
            'flex h-4 w-4 items-center justify-center rounded-full font-mono text-[8px] transition-colors';
          return (
            <div key={s} className="flex items-center">
              {i > 0 && (
                <div
                  className={`h-0.5 w-6 md:w-9 ${done || active ? 'bg-blue-500 dark:bg-cyan-400' : 'bg-slate-300 dark:bg-slate-700'}`}
                />
              )}
              <div className="flex flex-col items-center">
                <div
                  className={`${node} ${
                    active
                      ? 'bg-blue-600 text-white ring-2 ring-blue-400/50 dark:bg-cyan-400 dark:text-slate-950'
                      : done
                        ? 'bg-blue-500/80 text-white dark:bg-cyan-500/70 dark:text-slate-950'
                        : 'bg-slate-300 text-slate-600 dark:bg-slate-700 dark:text-slate-400'
                  }`}
                  data-testid={`stepper-node-${i}`}
                >
                  {i + 1}
                </div>
                <span
                  className={`mt-1 hidden font-mono text-[7px] uppercase tracking-wide md:block ${
                    active ? 'text-blue-700 dark:text-cyan-300' : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {s.replace(/_/g, ' ')}
                </span>
                {i === 0 && (
                  <span className="mt-0.5 font-mono text-[7px] text-slate-400" data-testid="stepper-t-first">
                    {fmt(inc.first_seen_simulated)}
                  </span>
                )}
                {i === cur && (
                  <span className="mt-0.5 font-mono text-[7px] text-slate-400" data-testid="stepper-t-current">
                    {fmt(inc.latest_simulated)}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>}
    </div>
  );
}
