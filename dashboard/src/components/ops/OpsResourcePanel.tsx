/**
 * Bottom-right roster (D.7): tabs Units / Incidents / Decisions with counts;
 * rows select entities in the scene; search + zone filtered; confidence
 * mini-bars on decisions.
 */
import { BatteryLow, Siren, ListFilter } from 'lucide-react';
import type { OpsSnapshot } from './opsData';
import { decisionStateMeta, INCIDENT_TYPE_LABEL, LIFECYCLE_STAGES, lifecycleIndex, matchesSearch, RESOURCE_TYPE_LABEL } from './opsData';
import { useOpsStore, type ListTab } from './opsStore';
import { Chip, ProgressBar } from './opsUi';

const TABS: Array<{ id: ListTab; label: string }> = [
  { id: 'units', label: 'UNITS' },
  { id: 'incidents', label: 'INCIDENTS' },
  { id: 'decisions', label: 'DECISIONS' },
];

export function OpsResourcePanel({ snapshot }: { snapshot: OpsSnapshot }) {
  const listTab = useOpsStore((s) => s.listTab);
  const setListTab = useOpsStore((s) => s.setListTab);
  const select = useOpsStore((s) => s.select);
  const selection = useOpsStore((s) => s.selection);
  const search = useOpsStore((s) => s.search);
  const zoneFocus = useOpsStore((s) => s.zoneFocus);
  const resourceTypes = useOpsStore((s) => s.resourceTypes);

  const zoneOk = (z: string) => zoneFocus == null || z === zoneFocus;

  const units = snapshot.resources.filter(
    (r) => resourceTypes[r.type] && zoneOk(r.zone) && matchesSearch(search, [r.resource_id, r.type, r.zone, r.assigned_incident_id]),
  );
  const incidents = snapshot.incidents.filter(
    (i) => zoneOk(i.zone) && matchesSearch(search, [i.incident_id, i.incident_type, i.zone, i.notes]),
  );
  const decisions = snapshot.decisions.filter((d) =>
    matchesSearch(search, [d.decision_id, d.incident_id, d.state, d.priority]),
  );

  const counts: Record<ListTab, number> = {
    units: units.length,
    incidents: incidents.length,
    decisions: decisions.length,
  };

  return (
    <div
      className="pointer-events-auto absolute bottom-16 right-2 z-20 w-72 max-h-[46%] overflow-hidden rounded-lg border border-slate-300/70 bg-white/95 shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-950/90"
      data-testid="ops-roster"
    >
      <div className="flex items-center border-b border-slate-200 dark:border-slate-700">
        <span className="ml-2 flex items-center gap-1 font-mono text-[9px] uppercase tracking-widest text-slate-500 dark:text-slate-400">
          <ListFilter className="h-3 w-3" /> Roster
        </span>
        <div className="ml-auto flex">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setListTab(t.id)}
              data-testid={`roster-tab-${t.id}`}
              className={`px-3 py-2 font-mono text-[10px] uppercase tracking-wide ${
                listTab === t.id
                  ? 'border-b-2 border-blue-600 text-blue-700 dark:border-cyan-400 dark:text-cyan-300'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {t.label} <span className="opacity-60">{counts[t.id]}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="max-h-40 overflow-y-auto" data-testid={`roster-list-${listTab}`}>
        {listTab === 'units' &&
          units.map((r) => (
            <button
              key={r.resource_id}
              data-testid={`roster-row-${r.resource_id}`}
              onClick={() => select({ kind: 'resource', id: r.resource_id })}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800 ${
                selection?.kind === 'resource' && selection.id === r.resource_id ? 'bg-blue-50 dark:bg-cyan-500/10' : ''
              }`}
            >
              <BatteryLow
                className={`h-3 w-3 ${r.status === 'offline' ? 'text-slate-400' : r.status === 'busy' ? 'text-amber-500' : 'text-emerald-500'}`}
              />
              <span className="font-mono">{r.resource_id}</span>
              <Chip tone={r.status === 'offline' ? 'neutral' : r.status === 'busy' ? 'warn' : 'good'}>
                {r.status.toUpperCase()}
              </Chip>
              <span className="ml-auto truncate text-slate-500 dark:text-slate-400">{RESOURCE_TYPE_LABEL[r.type]}</span>
            </button>
          ))}

        {listTab === 'incidents' &&
          incidents.map((i) => (
            <button
              key={i.incident_id}
              data-testid={`roster-row-${i.incident_id}`}
              onClick={() => select({ kind: 'incident', id: i.incident_id })}
              className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800 ${
                selection?.kind === 'incident' && selection.id === i.incident_id ? 'bg-blue-50 dark:bg-cyan-500/10' : ''
              }`}
            >
              <Siren
                className={`h-3 w-3 ${
                  i.lifecycle === 'resolved'
                    ? 'text-slate-400'
                    : i.severity_hint === 'severe'
                      ? 'text-rose-500'
                      : 'text-amber-500'
                }`}
              />
              <span className="font-mono">{i.incident_id}</span>
              <Chip tone={i.lifecycle === 'resolved' ? 'neutral' : 'info'}>
                {LIFECYCLE_STAGES[lifecycleIndex(i.lifecycle)].replace(/_/g, ' ')}
              </Chip>
              <span className="ml-auto truncate text-slate-500 dark:text-slate-400">{INCIDENT_TYPE_LABEL[i.incident_type]}</span>
            </button>
          ))}

        {listTab === 'decisions' &&
          decisions.map((d) => {
            const m = decisionStateMeta(d.state);
            return (
              <button
                key={d.decision_id}
                data-testid={`roster-row-${d.decision_id}`}
                onClick={() => select({ kind: 'incident', id: d.incident_id })}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <span className="font-mono">{d.decision_id}</span>
                <Chip
                  tone={m.level === 'ok' ? 'good' : m.level === 'warn' ? 'warn' : 'bad'}
                >
                  {d.state.replace(/_/g, ' ')}
                </Chip>
                <span className="ml-auto w-16">
                  <ProgressBar value={d.overall_confidence ?? null} />
                </span>
              </button>
            );
          })}

        {(listTab === 'units' ? units : listTab === 'incidents' ? incidents : decisions).length === 0 && (
          <div className="px-3 py-6 text-center font-mono text-[10px] text-slate-400">
            NO MATCHES {zoneFocus ? `· ZONE ${zoneFocus.toUpperCase()}` : ''}
          </div>
        )}
      </div>
    </div>
  );
}
