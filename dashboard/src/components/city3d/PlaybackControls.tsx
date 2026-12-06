import React from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { usePlaybackClock } from '../../sim/playbackClock';

const SPEEDS = [0.5, 1, 2, 4] as const;

/**
 * Visual playback controls. These pause/resume *animation* only and never
 * change authoritative backend state (that is controlled by the SIM play/pause
 * in the header). Labelled explicitly to avoid confusion.
 */
export const PlaybackControls: React.FC = () => {
  const paused = usePlaybackClock((s) => s.paused);
  const speed = usePlaybackClock((s) => s.speed);
  const toggle = usePlaybackClock((s) => s.toggle);
  const setSpeed = usePlaybackClock((s) => s.setSpeed);
  const reset = usePlaybackClock((s) => s.reset);

  return (
    <div
      className="hud-panel px-2 py-1 rounded-md border border-slate-700/60 flex items-center gap-1.5 text-[10px] font-mono"
      title="Visual playback — affects on-screen animation only, never the backend simulation"
    >
      <span className="text-slate-500 tracking-wider">VISUAL</span>
      <button
        type="button"
        onClick={toggle}
        className={`px-1.5 py-0.5 rounded flex items-center gap-1 transition-all border ${
          paused
            ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
            : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
        }`}
      >
        {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
        <span>{paused ? 'RESUME' : 'PAUSE'}</span>
      </button>
      <select
        value={speed}
        onChange={(e) => setSpeed(Number(e.target.value))}
        className="bg-slate-900/80 text-slate-300 border border-slate-700/60 rounded px-1 py-0.5 text-[10px] focus:outline-none"
        title="Playback speed (visual only)"
      >
        {SPEEDS.map((s) => (
          <option key={s} value={s}>
            {s}×
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={reset}
        className="px-1 py-0.5 rounded text-slate-500 hover:text-cyan-300 transition-all"
        title="Reset visual clock"
      >
        <RotateCcw className="w-3 h-3" />
      </button>
    </div>
  );
};
