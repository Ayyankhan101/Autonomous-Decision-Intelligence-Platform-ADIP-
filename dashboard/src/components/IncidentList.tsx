import React, { useMemo } from 'react';
import {
  AlertTriangle,
  Clock,
  Flame,
  LifeBuoy,
  Radio,
  Search,
  ShieldAlert,
  Truck,
  Wind,
} from 'lucide-react';
import type {
  DecisionRecord,
  DecisionState,
  IncidentRecord,
  IncidentType,
  Priority,
  Zone,
} from '../types/api';
import { useSimulationUiStore } from '../stores/simulationUiStore';

interface IncidentListProps {
  incidents: IncidentRecord[];
  decisions: DecisionRecord[];
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  newIncidentIds?: string[];
}

const TYPE_ICONS: Record<IncidentType, React.ReactNode> = {
  accident: <LifeBuoy className="w-3.5 h-3.5 text-rose-400" />,
  fire: <Flame className="w-3.5 h-3.5 text-orange-400" />,
  flood: <Wind className="w-3.5 h-3.5 text-cyan-400" />,
  traffic_spike: <Truck className="w-3.5 h-3.5 text-amber-400" />,
};

const ZONE_COLORS: Record<Zone, string> = {
  central: 'text-cyan-300 border-cyan-500/40 bg-cyan-950/40',
  north: 'text-emerald-300 border-emerald-500/40 bg-emerald-950/40',
  south: 'text-violet-300 border-violet-500/40 bg-violet-950/40',
  east: 'text-amber-300 border-amber-500/40 bg-amber-950/40',
  west: 'text-rose-300 border-rose-500/40 bg-rose-950/40',
};

const PRIORITY_BADGE: Record<Priority, { label: string; cls: string }> = {
  CRITICAL: { label: 'CRIT', cls: 'text-rose-300 bg-rose-950/80 border-rose-500/50' },
  HIGH: { label: 'HIGH', cls: 'text-amber-300 bg-amber-950/80 border-amber-500/50' },
  MEDIUM: { label: 'MED', cls: 'text-yellow-300 bg-yellow-950/80 border-yellow-500/50' },
  LOW: { label: 'LOW', cls: 'text-sky-300 bg-sky-950/80 border-sky-500/50' },
};

const STATE_BADGE: Record<DecisionState, { label: string; cls: string }> = {
  AUTO_APPROVED: { label: 'AUTO', cls: 'text-emerald-300 bg-emerald-950/60 border-emerald-500/40' },
  HOLD_FOR_HUMAN: { label: 'HOLD', cls: 'text-violet-300 bg-violet-950/60 border-violet-500/40' },
  CONTENTION_ESCALATION: { label: 'ESCALATED', cls: 'text-rose-300 bg-rose-950/60 border-rose-500/40' },
  OVERRIDE_ACTIVE: { label: 'OVERRIDDEN', cls: 'text-cyan-300 bg-cyan-950/60 border-cyan-500/40' },
  MODEL_DEGRADED: { label: 'DEGRADED', cls: 'text-orange-300 bg-orange-950/60 border-orange-500/40' },
  REJECTED_INPUT: { label: 'REJECTED', cls: 'text-slate-400 bg-slate-900 border-slate-700' },
};

function formatAge(firstSeen: string, latest: string): string {
  try {
    const diff = Math.max(0, Math.floor((new Date(latest).getTime() - new Date(firstSeen).getTime()) / 1000));
    if (diff < 60) return `${diff}s`;
    if (diff < 3600) return `${Math.floor(diff / 60)}m`;
    return `${Math.floor(diff / 3600)}h`;
  } catch {
    return '0s';
  }
}

export const IncidentList: React.FC<IncidentListProps> = ({
  incidents,
  decisions,
  selectedIncidentId,
  onSelectIncident,
  newIncidentIds = [],
}) => {
  const searchQuery = useSimulationUiStore((s) => s.searchQuery);
  const setSearchQuery = useSimulationUiStore((s) => s.setSearchQuery);
  const priorityFilter = useSimulationUiStore((s) => s.priorityFilter);
  const setPriorityFilter = useSimulationUiStore((s) => s.setPriorityFilter);

  // Map decision by incident_id for rapid state lookup
  const decisionMap = useMemo(() => {
    const map = new Map<string, DecisionRecord>();
    for (const d of decisions) {
      map.set(d.incident_id, d);
    }
    return map;
  }, [decisions]);

  const filteredIncidents = useMemo(() => {
    return incidents.filter((inc) => {
      const dec = decisionMap.get(inc.incident_id);
      const prio = dec?.priority;

      // Priority filter
      if (priorityFilter !== 'ALL' && prio !== priorityFilter) {
        return false;
      }

      // Search filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesId = inc.incident_id.toLowerCase().includes(q);
        const matchesType = inc.incident_type.toLowerCase().includes(q);
        const matchesZone = inc.zone.toLowerCase().includes(q);
        const matchesNotes = (inc.notes || '').toLowerCase().includes(q);
        if (!matchesId && !matchesType && !matchesZone && !matchesNotes) {
          return false;
        }
      }
      return true;
    });
  }, [incidents, decisionMap, priorityFilter, searchQuery]);

  return (
    <div className="hud-panel rounded-xl flex flex-col h-full overflow-hidden border border-cyan-500/20">
      {/* Header bar */}
      <div className="p-3 border-b border-cyan-500/15 bg-slate-950/60 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Radio className="w-4 h-4 text-cyan-400 animate-pulse" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">
            Incident queue
          </h2>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-950/80 text-cyan-300 border border-cyan-800/40">
            {incidents.length}
          </span>
        </div>
        <div className="text-[10px] font-mono text-slate-500">
          {filteredIncidents.length} visible
        </div>
      </div>

      {/* Search & Filter Controls */}
      <div className="p-2.5 border-b border-cyan-500/10 space-y-2 bg-slate-950/30">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search incident ID, type, zone…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-slate-950/90 border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none font-mono"
          />
        </div>

        {/* Priority Filter Pills */}
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 text-[10px] font-mono">
          {(['ALL', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((p) => (
            <button
              key={p}
              onClick={() => setPriorityFilter(p)}
              className={`px-2 py-0.5 rounded transition-all whitespace-nowrap ${
                priorityFilter === p
                  ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-500/50 shadow-[0_0_8px_rgba(6,182,212,0.2)]'
                  : 'bg-slate-900/60 text-slate-400 border border-slate-800/80 hover:text-slate-200'
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      {/* Incident List Items */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/50 p-1.5 space-y-1.5">
        {filteredIncidents.length === 0 ? (
          <div className="py-12 px-4 text-center text-xs font-mono text-slate-500 flex flex-col items-center justify-center gap-2">
            <Radio className="w-6 h-6 text-slate-700 animate-pulse" />
            <span>No incidents matching active filters</span>
          </div>
        ) : (
          filteredIncidents.map((inc) => {
            const dec = decisionMap.get(inc.incident_id);
            const isSelected = inc.incident_id === selectedIncidentId;
            const isNew = newIncidentIds.includes(inc.incident_id);
            const prio = dec?.priority;
            const state = dec?.state;
            const prioBadge = prio ? PRIORITY_BADGE[prio] : {label:'Pending',cls:'text-slate-400'};
            const stateBadge = state ? STATE_BADGE[state] : undefined;
            const age = formatAge(inc.first_seen_simulated, inc.latest_simulated);
            const hasBadData = inc.validation_status === 'hard_rejected';
            const hasSoftFlag = inc.validation_status === 'soft_flagged';

            return (
              <div
                key={inc.incident_id} role="button" tabIndex={0} aria-pressed={isSelected} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();onSelectIncident(inc.incident_id)}}}
                onClick={() => onSelectIncident(inc.incident_id)}
                className={`p-2.5 rounded-lg border transition-all cursor-pointer relative overflow-hidden ${
                  isSelected
                    ? 'bg-cyan-950/40 border-cyan-400/80 shadow-[0_0_15px_rgba(6,182,212,0.18)]'
                    : 'bg-slate-950/50 border-slate-800/80 hover:border-cyan-500/40 hover:bg-slate-900/40'
                } ${isNew ? 'ring-1 ring-cyan-400 animate-pulse' : ''}`}
              >
                {/* Active selection bar indicator */}
                {isSelected && (
                  <div className="absolute top-0 left-0 bottom-0 w-1 bg-gradient-to-b from-cyan-400 to-blue-500 shadow-[0_0_8px_rgba(6,182,212,0.8)]" />
                )}

                {/* Top row: ID, type, age */}
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-1.5">
                    {TYPE_ICONS[inc.incident_type]}
                    <span className="font-mono font-bold text-xs text-slate-100">
                      {inc.incident_id} · {inc.incident_type.replaceAll('_',' ')}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 text-[10px] font-mono text-slate-400">
                    <Clock className="w-3 h-3 text-slate-500" />
                    <span>{age}</span>
                  </div>
                </div>

                {/* Second row: District, Priority, State pills */}
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                  {/* Zone pill */}
                  <span
                    className={`px-1.5 py-0.5 rounded border uppercase text-[9px] font-semibold ${
                      ZONE_COLORS[inc.zone] || 'text-slate-400 border-slate-800 bg-slate-950'
                    }`}
                  >
                    {inc.zone}
                  </span>

                  {/* Governed Priority pill */}
                  <span className={`px-1.5 py-0.5 rounded border font-bold text-[9px] ${prioBadge.cls}`}>
                    {prioBadge.label}
                  </span>

                  {/* Decision State pill */}
                  {stateBadge && (
                    <span className={`px-1.5 py-0.5 rounded border font-semibold text-[9px] ${stateBadge.cls}`}>
                      {stateBadge.label}
                    </span>
                  )}

                  {/* Bad-data warning */}
                  {hasBadData && (
                    <span
                      className="px-1.5 py-0.5 rounded bg-rose-950 text-rose-300 border border-rose-500/50 flex items-center gap-1 text-[9px]"
                      title="Hard rejected by ingestion validation"
                    >
                      <ShieldAlert className="w-2.5 h-2.5 text-rose-400" />
                      <span>BAD DATA</span>
                    </span>
                  )}
                  {hasSoftFlag && !hasBadData && (
                    <span
                      className="px-1.5 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-500/50 flex items-center gap-1 text-[9px]"
                      title="Soft flagged data quality warning"
                    >
                      <AlertTriangle className="w-2.5 h-2.5 text-amber-400" />
                      <span>FLAGGED</span>
                    </span>
                  )}

                  {/* Reports count */}
                  {inc.report_count > 1 && (
                    <span className="ml-auto text-[9px] text-slate-500">
                      {inc.report_count} reports
                    </span>
                  )}
                </div>

                {/* Sanitized snippet of incident notes (treated as untrusted text!) */}
                {inc.notes && (
                  <div className="mt-1.5 text-[10px] text-slate-400 font-mono truncate bg-slate-900/60 px-1.5 py-0.5 rounded border border-slate-800/60">
                    "{inc.notes}"
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
