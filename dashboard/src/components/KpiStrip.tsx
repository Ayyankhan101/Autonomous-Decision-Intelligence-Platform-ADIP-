import type React from 'react';
import { useState } from 'react';
import { Activity, Timer, Layers, Gauge } from 'lucide-react';
import type {
  DecisionRecord,
  IncidentRecord,
  LatencyPoint,
  Resource,
  StatePayload,
} from '../types/api';
import { filterOpenIncidents } from '../lib/incidents';
import { Sparkline } from './Sparkline';

interface KpiStripProps {
  state: StatePayload | null;
  incidents: IncidentRecord[];
  decisions: DecisionRecord[];
  resources: Resource[];
  latencySeries: LatencyPoint[];
}

function KpiCard({
  icon,
  label,
  value,
  sub,
  accent,
  delta,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: React.ReactNode;
  accent: string;
  delta?: number | null;
}) {
  return (
    <div className="bg-slate-900/80 border border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3 flex-1 min-w-0">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className={`p-1.5 rounded-md bg-slate-950 border border-slate-800 ${accent}`}>
          {icon}
        </div>
        <div className="min-w-0">
          <div className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">
            {label}
          </div>
          <div className="text-lg font-bold text-slate-100 font-mono leading-tight">
            {value}
            {delta != null && delta !== 0 && (
              <span
                className={`ml-1.5 text-[10px] font-mono ${
                  delta > 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {delta > 0 ? '▲' : '▼'}{Math.abs(delta)}
              </span>
            )}
          </div>
        </div>
      </div>
      <div className="flex flex-col items-end gap-1">
        {sub}
      </div>
    </div>
  );
}

const HIST_MAX = 40;

function useHistory(value: number): number[] {
  const [hist, setHist] = useState<number[]>([]);
  const [prevValue, setPrevValue] = useState<number | undefined>(undefined);
  if (prevValue !== value) {
    setPrevValue(value);
    setHist((h) => {
      if (h.length > 0 && h[h.length - 1] === value) return h;
      const next = [...h, value];
      if (next.length > HIST_MAX) next.shift();
      return next;
    });
  }
  return hist;
}

export const KpiStrip: React.FC<KpiStripProps> = ({
  state,
  incidents,
  decisions,
  resources,
  latencySeries,
}) => {
  const open = state?.open_incident_count ?? filterOpenIncidents(incidents).length;
  const total = resources.length;
  const available = resources.filter((r) => r.status === 'available').length;
  const busy = resources.filter((r) => r.status === 'assigned' || r.status === 'busy').length;
  const utilPct = total > 0 ? Math.round((busy / total) * 100) : 0;
  const latencies = latencySeries.map((p) => p.v);
  const lastLatency = latencies.length > 0 ? latencies[latencies.length - 1] : null;

  const openHist = useHistory(open);
  const decisionHist = useHistory(decisions.length);

  const prev = (h: number[]) => (h.length >= 2 ? h[h.length - 2] : null);
  const dOpen = prev(openHist) !== null ? open - prev(openHist)! : null;
  const dDec = prev(decisionHist) !== null ? decisions.length - prev(decisionHist)! : null;

  return (
    <div className="flex flex-wrap gap-3">
      <KpiCard
        icon={<Activity className="w-4 h-4 text-rose-400" />}
        label="Open Incidents"
        value={state ? String(open) : 'N/A'}
        delta={state ? dOpen : null}
        sub={
          <>
            <Sparkline values={openHist} stroke="#fb7185" width={72} height={18} />
            <span className="text-[10px] font-mono text-slate-500">
              {state ? `of ${incidents.length} total` : 'Waiting for API snapshot'}
              {open > 5 && <span className="text-rose-400"> · surge</span>}
            </span>
          </>
        }
        accent="text-rose-400"
      />
      <KpiCard
        icon={<Layers className="w-4 h-4 text-blue-400" />}
        label="AI Decisions"
        value={state ? String(decisions.length) : 'N/A'}
        delta={state ? dDec : null}
        sub={
          <>
            <Sparkline values={decisionHist} stroke="#60a5fa" width={72} height={18} />
            <span className="text-[10px] font-mono text-slate-500">
              {state?.laya_mode ? state.laya_mode.toUpperCase() : 'Waiting for API snapshot'}
            </span>
          </>
        }
        accent="text-blue-400"
      />
      <KpiCard
        icon={<Timer className="w-4 h-4 text-teal-400" />}
        label="AI Engine Latency"
        value={!state ? 'N/A' : lastLatency === null ? '—' : `${Math.round(lastLatency)} ms`}
        sub={
          <>
            <Sparkline values={latencies} />
            {lastLatency != null && lastLatency > 300 && (
              <span className="text-[10px] font-mono text-amber-400">· above 300 ms target</span>
            )}
          </>
        }
        accent="text-teal-400"
      />
      <KpiCard
        icon={<Gauge className="w-4 h-4 text-emerald-400" />}
        label="Available Emergency Units"
        value={state ? String(available) : 'N/A'}
        sub={
          <>
            <span className="text-[10px] font-mono text-slate-500">
              {state ? `${available} of ${resources.length} ready · ${utilPct}% deployed` : 'Waiting for API snapshot'}
            </span>
          </>
        }
        accent="text-emerald-400"
      />
    </div>
  );
};
