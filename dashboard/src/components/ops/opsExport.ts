/**
 * Replay export (D.6) — honest WebM recorder.
 * Drives the store's replay clock at 16× (60 sim-s per real-s), composites the
 * live R3F canvas onto an offscreen 2D canvas each frame, burns annotation
 * overlays, and encodes via MediaRecorder (vp9 → vp8 → bare webm).
 * Feature detection is honest: unsupported browsers get onError('…'), never a
 * fake download. Requires the Canvas to be created with
 * gl={{ preserveDrawingBuffer: true }} (OpsView does).
 */
import { useOpsStore } from './opsStore';
import type { TimelineEvent } from './opsReplay';

export interface ExportOptions {
  /** epoch ms corresponding to minSec = 0 (the bundle's earliest event) */
  t0Ms: number;
  minSec: number;
  maxSec: number;
  /** scrubber events (flash lines) */
  events: TimelineEvent[];
  onProgress?: (p: number) => void;
  onDone?: (filename: string) => void;
  onError?: (reason: string) => void;
}

/** 16× = 60 simulated seconds per real second (spec D.6). */
const SIM_RATE = 60;

let abortRequested = false;

export function abortExport(): void {
  abortRequested = true;
}

/** Human-honest support probe: returns null when supported, else the reason. */
export function recordingUnsupportedReason(): string | null {
  if (typeof MediaRecorder === 'undefined') return 'MediaRecorder API unavailable';
  if (
    typeof HTMLCanvasElement === 'undefined' ||
    typeof HTMLCanvasElement.prototype.captureStream !== 'function'
  ) {
    return 'canvas.captureStream() unavailable';
  }
  if (!pickMime()) return 'no supported video codec (need webm/vp9 or vp8)';
  return null;
}

/** vp9 → vp8 → bare webm; first codec the browser actually claims. */
export function pickMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c)) return c;
    } catch {
      // exotic user agents may throw on isTypeSupported — keep probing
    }
  }
  return null;
}

function simulatedClock(t0Ms: number, tSec: number): string {
  const d = new Date(t0Ms + tSec * 1000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function exportReplayWebM(o: ExportOptions): void {
  const reason = recordingUnsupportedReason();
  if (reason) {
    o.onError?.(`${reason} — recording skipped, not faked`);
    return;
  }
  const viewport = document.getElementById('ops-viewport');
  const glCanvas = viewport?.querySelector('canvas');
  if (!glCanvas) {
    o.onError?.('renderer canvas not found — recording skipped');
    return;
  }
  const mime = pickMime();
  if (!mime) {
    o.onError?.('no supported codec — recording skipped');
    return;
  }

  const off = document.createElement('canvas');
  const W = Math.min(1440, glCanvas.width);
  const scale = W / glCanvas.width;
  off.width = Math.round(glCanvas.width * scale);
  off.height = Math.round(glCanvas.height * scale);
  const ctx = off.getContext('2d');
  if (!ctx) {
    o.onError?.('2d compositing context unavailable');
    return;
  }

  const stream = off.captureStream(30);
  let rec: MediaRecorder;
  try {
    rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
  } catch (err) {
    o.onError?.(`recorder init failed: ${String(err)}`);
    stream.getTracks().forEach((t) => t.stop());
    return;
  }

  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  abortRequested = false;
  const setReplayT = useOpsStore.getState().setReplayT;
  const start = performance.now();
  let done = false;

  rec.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    if (abortRequested) {
      o.onError?.('export cancelled');
      return;
    }
    const blob = new Blob(chunks, { type: mime });
    if (blob.size === 0) {
      o.onError?.('recorder produced no data — recording skipped');
      return;
    }
    const name = `jevcity-replay-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.webm`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    o.onDone?.(name);
  };

  rec.start(200);

  const stopAll = () => {
    if (done) return;
    done = true;
    if (rec.state !== 'inactive') rec.stop();
  };

  const barH = Math.round(off.height * 0.075);

  const frame = () => {
    if (done) return;
    if (abortRequested) {
      stopAll();
      return;
    }
    const elapsed = (performance.now() - start) / 1000;
    const T = o.minSec + elapsed * SIM_RATE;
    if (T >= o.maxSec) {
      setReplayT(o.maxSec);
      o.onProgress?.(1);
      stopAll();
      return;
    }
    setReplayT(T);
    o.onProgress?.((T - o.minSec) / Math.max(1e-6, o.maxSec - o.minSec));

    ctx.drawImage(glCanvas, 0, 0, off.width, off.height);
    const { width: w, height: h } = off;
    // top annotation bar
    ctx.fillStyle = 'rgba(2,6,18,0.82)';
    ctx.fillRect(0, 0, w, barH);
    ctx.fillStyle = '#7dd3fc';
    ctx.font = `${Math.round(h * 0.032)}px monospace`;
    ctx.fillText(
      `JEVCITY REPLAY · ${simulatedClock(o.t0Ms, T)} sim · 16×`,
      Math.round(w * 0.02),
      Math.round(barH * 0.62),
    );
    // progress underline
    const p = (T - o.minSec) / Math.max(1e-6, o.maxSec - o.minSec);
    ctx.fillStyle = '#22d3ee';
    ctx.fillRect(0, barH, Math.round(w * p), 3);
    // event flash lines: active within ±45 sim-s
    for (const e of o.events) {
      const dt = Math.abs(e.tSec - T);
      if (dt < 45) {
        const alpha = 1 - dt / 45;
        ctx.fillStyle = `rgba(244,63,94,${(0.75 * alpha).toFixed(3)})`;
        ctx.fillRect(0, barH + 3, w, Math.max(2, Math.round(h * 0.012 * (0.5 + alpha))));
        ctx.fillStyle = `rgba(255,228,230,${(0.9 * alpha).toFixed(3)})`;
        ctx.font = `${Math.round(h * 0.026)}px monospace`;
        ctx.fillText(`EVENT ${e.kind.toUpperCase()} ${e.id} — ${e.title}`, Math.round(w * 0.02), barH + Math.round(h * 0.07));
        break; // one flash at a time
      }
    }
    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);
}
