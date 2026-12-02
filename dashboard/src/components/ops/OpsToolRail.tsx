/**
 * Vertical tool rail (D.7): zoom ±, reset view, auto-rotate, heat toggle,
 * replay toggle, fullscreen. Fullscreen uses the standard WebView API
 * (documentElement.requestFullscreen) — reported honestly when unavailable.
 */
import { useEffect, useState } from 'react';
import { Flame, History, Maximize, Minus, Pause, Play, Plus, RotateCcw, RotateCw } from 'lucide-react';
import { useOpsStore } from './opsStore';
import { IconBtn } from './opsUi';

export function OpsToolRail() {
  const zoomIn = useOpsStore((s) => s.zoomIn);
  const zoomOut = useOpsStore((s) => s.zoomOut);
  const resetView = useOpsStore((s) => s.resetView);
  const autoRotate = useOpsStore((s) => s.autoRotate);
  const toggleAutoRotate = useOpsStore((s) => s.toggleAutoRotate);
  const heatOn = useOpsStore((s) => s.heatOn);
  const toggleHeat = useOpsStore((s) => s.toggleHeat);
  const replayOpen = useOpsStore((s) => s.replayOpen);
  const toggleReplay = useOpsStore((s) => s.toggleReplay);
  const replayT = useOpsStore((s) => s.replayT);
  const setPlaying = useOpsStore((s) => s.setPlaying);
  const playing = useOpsStore((s) => s.playing);
  const [fsError, setFsError] = useState<string | null>(null);

  const fullscreen = () => {
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    const doc = document as Document & { webkitExitFullscreen?: () => void };
    try {
      if (document.fullscreenElement) {
        void document.exitFullscreen();
      } else if (el.requestFullscreen) {
        void el.requestFullscreen();
      } else if (el.webkitRequestFullscreen) {
        el.webkitRequestFullscreen();
      } else {
        setFsError('fullscreen unavailable in this browser');
        setTimeout(() => setFsError(null), 2500);
      }
    } catch {
      setFsError('fullscreen blocked');
      setTimeout(() => setFsError(null), 2500);
    }
    void doc;
  };

  // exiting replay also stops playback
  useEffect(() => {
    if (!replayOpen && playing) setPlaying(false);
  }, [replayOpen, playing, setPlaying]);

  return (
    <div
      className="pointer-events-auto absolute right-2 top-1/2 z-20 flex -translate-y-1/2 flex-col gap-1.5 rounded-lg border border-slate-300/70 bg-white/90 p-1 shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-950/85"
      data-testid="ops-tool-rail"
    >
      <IconBtn icon={Plus} onClick={zoomIn} title="zoom in" testid="ops-zoom-in" />
      <IconBtn icon={Minus} onClick={zoomOut} title="zoom out" testid="ops-zoom-out" />
      <IconBtn icon={RotateCcw} onClick={resetView} title="reset view" testid="ops-reset-view" />
      <IconBtn icon={RotateCw} onClick={toggleAutoRotate} active={autoRotate} title="auto rotate" testid="ops-auto-rotate" />
      <IconBtn icon={Flame} onClick={toggleHeat} active={heatOn} title="heat overlay" testid="ops-heat" />
      <IconBtn
        icon={replayOpen ? Pause : History}
        onClick={() => {
          if (replayT != null || playing) {
            setPlaying(false);
          }
          toggleReplay();
        }}
        active={replayOpen}
        title={replayOpen ? 'exit replay' : 'open replay timeline'}
        testid="ops-replay-toggle"
      />
      <IconBtn icon={Maximize} onClick={fullscreen} title="fullscreen" testid="ops-fullscreen" />
      {fsError && (
        <div className="absolute right-11 top-full mt-1 w-40 rounded border border-amber-400 bg-amber-50 px-2 py-1 font-mono text-[9px] text-amber-700 shadow dark:bg-amber-500/15 dark:text-amber-300">
          {fsError}
        </div>
      )}
      {replayOpen && replayT != null && (
        <IconBtn
          icon={Play}
          onClick={() => setPlaying(true)}
          title="resume playback (from replay bar)"
          testid="ops-play-nudge"
        />
      )}
      <small className="px-0.5 text-center font-mono text-[7px] tracking-tight text-slate-400">OSM ODbL</small>
    </div>
  );
}
