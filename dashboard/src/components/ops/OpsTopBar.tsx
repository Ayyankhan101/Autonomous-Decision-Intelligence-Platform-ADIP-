/**
 * Top HUD bar (D.7): wordmark + logo, search with `/` hotkey (Esc clears,
 * ignored while typing in another input), zone <select>, LIVE/STALE
 * clock pill, alerts bell + popover, theme toggle, operator chip.
 */
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, Boxes, Moon, Search, Sun, X } from 'lucide-react';
import type { OpsSnapshot } from './opsData';
import { currentDecisions } from '../../lib/decisions';
import { useOpsStore } from './opsStore';
import type { Zone } from '../../types/api';
import { IconBtn } from './opsUi';

export function OpsTopBar({ snapshot, live }: { snapshot: OpsSnapshot; live: boolean }) {
  const search = useOpsStore((s) => s.search);
  const setSearch = useOpsStore((s) => s.setSearch);
  const zoneFocus = useOpsStore((s) => s.zoneFocus);
  const setZoneFocus = useOpsStore((s) => s.setZoneFocus);
  const themeName = useOpsStore((s) => s.themeName);
  const toggleTheme = useOpsStore((s) => s.toggleTheme);
  const inputRef = useRef<HTMLInputElement>(null);
  const [bellOpen, setBellOpen] = useState(false);

  // `/` focuses search (ignored while typing in inputs); Esc clears
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLSelectElement)) {
        e.preventDefault();
        inputRef.current?.focus();
      }
      if (e.key === 'Escape' && document.activeElement === inputRef.current) {
        setSearch('');
        inputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [setSearch]);

  // alerts = incidents whose CURRENT decision still needs a human
  const distinctAlerts = currentDecisions(snapshot.decisions).filter(
    (d) => d.state === 'HOLD_FOR_HUMAN' || d.state === 'CONTENTION_ESCALATION',
  );

  // "LIVE" alone would mislead: units, incidents and the clock are simulated even with live feeds.
  // Say SIMULATION for the mock feed, LIVE FEEDS for the real ones, and nothing stronger when unknown.
  const feedMode = snapshot.state?.feed_mode;
  const mode = !live
    ? 'STALE'
    : feedMode === 'mock'
      ? 'SIMULATION'
      : feedMode === 'live'
        ? 'LIVE FEEDS'
        : 'CONNECTED';
  const clock = snapshot.state?.simulated_time ?? '';
  const hhmm = clock ? new Date(clock).toISOString().slice(11, 16) : '--:--';

  return (
    <div className="pointer-events-auto relative z-30 flex w-full shrink-0 items-center gap-2 px-2 pt-2" data-testid="ops-topbar">
      {/* wordmark */}
      <div className="flex items-center gap-2 rounded-lg border border-slate-300/70 bg-white/90 px-3 py-2 shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-950/85">
        <span className="flex h-6 w-6 items-center justify-center rounded bg-blue-600 text-white dark:bg-cyan-500/90 dark:text-slate-950">
          <Boxes className="h-4 w-4" />
        </span>
        <span className="font-mono text-xs font-bold uppercase tracking-widest text-slate-800 dark:text-cyan-100">
          CITY OPS
        </span>
      </div>

      {/* search */}
      <div className="relative min-w-40 flex-1 max-w-sm rounded-lg border border-slate-300/70 bg-white/90 shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-950/85">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          ref={inputRef}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search units / incidents…  /"
          data-testid="ops-search"
          className="w-full rounded-lg bg-transparent py-2 pl-7 pr-7 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none dark:text-slate-200"
        />
        {search && (
          <button
            onClick={() => setSearch('')}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            aria-label="clear search"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* zone select */}
      <div className="rounded-lg border border-slate-300/70 bg-white/90 px-1 py-1 shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-950/85">
        <select
          value={zoneFocus ?? ''}
          onChange={(e) => setZoneFocus((e.target.value || null) as Zone | null)}
          data-testid="ops-zone-select"
          className="bg-transparent px-1 text-xs font-mono text-slate-700 focus:outline-none dark:text-slate-200"
        >
          <option value="">All zones</option>
          <option value="central">Central</option>
          <option value="north">North</option>
          <option value="south">South</option>
          <option value="east">East</option>
          <option value="west">West</option>
        </select>
      </div>

      {/* clock / mode pill */}
      <div
        data-testid="ops-mode-pill"
        className={`rounded-lg border px-3 py-2 font-mono text-[11px] uppercase tracking-widest shadow-lg backdrop-blur ${
          mode === 'LIVE FEEDS'
            ? 'border-emerald-400 bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/50'
            : mode === 'SIMULATION'
              ? 'border-cyan-400 bg-cyan-50 text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/50'
              : 'border-amber-400 bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/50'
        }`}
      >
        {mode} · {hhmm}{mode === 'SIMULATION' ? '' : ' sim'}
      </div>

      {/* alerts bell */}
      <div className="relative">
        <IconBtn
          icon={Bell}
          active={bellOpen}
          badge={distinctAlerts.length || null}
          title="guardrail alerts"
          testid="ops-bell"
          onClick={() => setBellOpen((v) => !v)}
        />
        {bellOpen && (
          <div
            data-testid="ops-bell-popover"
            className="absolute right-0 top-11 w-72 rounded-lg border border-slate-300 bg-white p-2 shadow-xl dark:border-slate-700 dark:bg-slate-950/95"
          >
            <div className="px-2 py-1 font-mono text-[10px] uppercase tracking-widest text-slate-500 dark:text-slate-400">
              Guardrail alerts
            </div>
            {distinctAlerts.length === 0 ? (
              <div className="px-2 py-3 text-center text-xs text-slate-400">No open guardrail holds</div>
            ) : (
              distinctAlerts.map((a) => (
                <button
                  key={a.decision_id}
                  onClick={() => {
                    useOpsStore.getState().select({ kind: 'incident', id: a.incident_id });
                    setBellOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <AlertTriangle className={`h-3.5 w-3.5 ${a.state === 'CONTENTION_ESCALATION' ? 'text-rose-500' : 'text-amber-500'}`} />
                  <span className="font-mono text-[11px] text-slate-700 dark:text-slate-200">{a.incident_id}</span>
                  <span className="ml-auto font-mono text-[10px] uppercase opacity-70">{a.state}</span>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {/* theme toggle */}
      <IconBtn
        icon={themeName === 'dark' ? Sun : Moon}
        onClick={toggleTheme}
        title="toggle theme"
        testid="ops-theme-toggle"
      />

      {/* operator chip */}
      <div className="flex items-center gap-2 rounded-lg border border-slate-300/70 bg-white/90 px-3 py-2 shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-950/85">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-600 font-mono text-[9px] font-bold text-white dark:bg-cyan-500 dark:text-slate-950">
          OC
        </span>
        <span className="hidden font-mono text-[10px] uppercase tracking-wide text-slate-600 md:inline dark:text-slate-300">
          Ops Commander
        </span>
      </div>
    </div>
  );
}
