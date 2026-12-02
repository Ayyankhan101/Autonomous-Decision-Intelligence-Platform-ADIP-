/**
 * Replay bar (D.7 / D.5 / D.6): play/pause, speed cycle (1→4→16), range
 * slider with decision-event ticks, sim clock, Export button, LIVE exit.
 * Honesty note: the bundle is an approximate reconstruction — labelled.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pause, Play, X, Zap } from 'lucide-react';
import type { OpsSnapshot } from './opsData';
import { replayBounds, timelineEvents } from './opsReplay';
import { useOpsStore } from './opsStore';
import { exportReplayWebM, recordingUnsupportedReason } from './opsExport';

function simClock(t0Ms: number, tSec: number): string {
  const d = new Date(t0Ms + tSec * 1000);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return d.toISOString().slice(11, 19);
}

export function OpsReplayBar({ snapshot }: { snapshot: OpsSnapshot }) {
  const replayT = useOpsStore((s) => s.replayT);
  const setReplayT = useOpsStore((s) => s.setReplayT);
  const playing = useOpsStore((s) => s.playing);
  const setPlaying = useOpsStore((s) => s.setPlaying);
  const speed = useOpsStore((s) => s.replaySpeed);
  const cycleSpeed = useOpsStore((s) => s.cycleSpeed);
  const toggleReplay = useOpsStore((s) => s.toggleReplay);

  const bounds = useMemo(() => replayBounds(snapshot), [snapshot]);
  const events = useMemo(() => timelineEvents(snapshot).filter((e) => e.kind === 'decision'), [snapshot]);
  const decisionTicks = events.map((e) => e.tSec);

  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const rafRef = useRef<number | null>(null);
  const lastRef = useRef<number>(0);

  // playback loop: advance T at the chosen speed
  useEffect(() => {
    if (!playing) {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      return;
    }
    lastRef.current = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - lastRef.current) / 1000);
      lastRef.current = now;
      const cur = useOpsStore.getState().replayT ?? 0;
      const next = cur + dt * speed;
      if (next >= bounds.span) {
        setReplayT(bounds.span);
        setPlaying(false);
        return;
      }
      setReplayT(next);
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
  }, [playing, speed, bounds.span, setReplayT, setPlaying]);

  const t0Ms = bounds.t0;
  const cur = replayT ?? 0;

  const startExport = () => {
    const unsupported = recordingUnsupportedReason();
    if (unsupported) {
      setExportMsg(`recording unavailable (${unsupported}) — skipped, not faked`);
      return;
    }
    setExporting(true);
    setExportMsg('recording 16×…');
    setPlaying(false);
    exportReplayWebM({
      t0Ms,
      minSec: 0,
      maxSec: bounds.span,
      events: timelineEvents(snapshot),
      onDone: (name) => {
        setExporting(false);
        setExportMsg(`saved ${name}`);
        setTimeout(() => setExportMsg(null), 4000);
      },
      onError: (reason) => {
        setExporting(false);
        setExportMsg(reason);
      },
    });
  };

  return (
    <div
      className="pointer-events-auto absolute bottom-2 left-1/2 z-30 w-[min(720px,calc(100%-1rem))] -translate-x-1/2 rounded-lg border border-violet-400/60 bg-violet-950/90 p-3 shadow-2xl backdrop-blur"
      data-testid="ops-replay-bar"
    >
      <div className="flex items-center gap-2">
        <button
          onClick={() => setPlaying(!playing)}
          data-testid="replay-play"
          className="flex h-8 w-8 items-center justify-center rounded bg-violet-600 text-white hover:bg-violet-500"
          aria-label={playing ? 'pause replay' : 'play replay'}
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </button>
        <button
          onClick={cycleSpeed}
          data-testid="replay-speed"
          title="cycle speed"
          className="flex items-center gap-1 rounded border border-violet-500/60 px-2 py-1.5 font-mono text-[10px] text-violet-300 hover:bg-violet-500/20"
        >
          <Zap className="h-3 w-3" /> {speed}×
        </button>

        {/* slider with decision ticks */}
        <div className="relative flex-1">
          <input
            type="range"
            min={0}
            max={Math.max(1, bounds.span)}
            step={0.5}
            value={cur}
            onChange={(e) => {
              setPlaying(false);
              setReplayT(Number(e.target.value));
            }}
            data-testid="replay-slider"
            className="w-full accent-violet-500"
          />
          <div className="pointer-events-none absolute inset-x-0 top-0 h-1.5">
            {decisionTicks.map((t, i) => (
              <span
                key={i}
                data-testid="replay-tick"
                className="absolute h-2 w-0.5 rounded bg-amber-400"
                style={{ left: `${Math.min(100, (t / Math.max(1, bounds.span)) * 100)}%` }}
              />
            ))}
          </div>
        </div>

        <span className="font-mono text-[11px] text-violet-200" data-testid="replay-clock">
          {simClock(t0Ms, cur)}
        </span>

        <button
          onClick={startExport}
          disabled={exporting}
          data-testid="replay-export"
          className="flex items-center gap-1 rounded bg-cyan-600 px-2 py-1.5 font-mono text-[10px] uppercase text-white hover:bg-cyan-500 disabled:opacity-50"
        >
          <Download className="h-3 w-3" /> {exporting ? 'REC…' : 'Export'}
        </button>

        <button
          onClick={() => {
            setPlaying(false);
            toggleReplay(); // back to live view
            setReplayT(null);
          }}
          data-testid="replay-exit"
          className="flex items-center gap-1 rounded border border-violet-500/60 px-2 py-1.5 font-mono text-[10px] uppercase text-violet-300 hover:bg-violet-500/20"
        >
          <X className="h-3 w-3" /> LIVE
        </button>
      </div>

      <div className="mt-1.5 flex items-center justify-between font-mono text-[8px] uppercase tracking-wider text-violet-400/80">
        <span data-testid="replay-honesty">
          ⚠ approximate reconstruction from decision timestamps — not a real recording of telemetry
        </span>
        {exportMsg && <span data-testid="replay-export-msg" className="text-cyan-300">{exportMsg}</span>}
      </div>
    </div>
  );
}
