/**
 * WebGL capability detection and context-loss classification.
 *
 * Kept as pure TS (no JSX / three.js / R3F imports) so the 3D world, the
 * decision logic and backend integration stay in separate modules. The 3D
 * scene consumes these helpers; this module does not import them.
 */

export type WebGLStatus =
  | 'ok' // context available
  | 'unavailable' // initial capability check failed (no WebGL at all)
  | 'lost' // context lost mid-session (recovery pending)
  | 'recovered' // context was restored
  | 'failed'; // context lost and did not recover in time (sticky fallback)

export interface WebGLCapability {
  supported: boolean;
  reason?: string;
}

/**
 * Detects whether a WebGL context can be created at all.
 * Uses a throwaway canvas so we never disturb a live renderer.
 */
export function detectWebGL(): WebGLCapability {
  if (typeof document === 'undefined') {
    return { supported: false, reason: 'No DOM available' };
  }
  try {
    const canvas = document.createElement('canvas');
    const gl =
      (canvas.getContext('webgl2') as WebGL2RenderingContext | null) ??
      (canvas.getContext('webgl') as WebGLRenderingContext | null) ??
      (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null);
    if (!gl) {
      return { supported: false, reason: 'WebGL context unavailable' };
    }
    // Free the throwaway context immediately so we don't leak it.
    const lose = gl.getExtension('WEBGL_lose_context');
    lose?.loseContext();
    return { supported: true };
  } catch (err) {
    return {
      supported: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Milliseconds to wait for a `webglcontextrestored` event before giving up. */
export const CONTEXT_RECOVERY_TIMEOUT_MS = 4000;

/** After this many unrecoverable losses we stop retrying and show the fallback. */
export const MAX_RECOVERY_ATTEMPTS = 2;

/**
 * Attaches context-loss listeners to a canvas element.
 * Returns a detach function.
 *
 * - `webglcontextlost`     -> preventDefault() so the browser allows restore
 * - `webglcontextrestored` -> onRestored()
 * - if restore never fires within `timeoutMs` -> onFailed()
 */
export function bindContextLossHandlers(
  canvas: HTMLCanvasElement,
  handlers: {
    onLost: () => void;
    onRestored: () => void;
    onFailed: () => void;
    timeoutMs?: number;
  },
): () => void {
  const timeoutMs = handlers.timeoutMs ?? CONTEXT_RECOVERY_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clear = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const onLost = (e: Event) => {
    // Cancelable so the browser will emit webglcontextrestored later.
    e.preventDefault();
    handlers.onLost();
    clear();
    timer = setTimeout(() => {
      timer = null;
      handlers.onFailed();
    }, timeoutMs);
  };

  const onRestored = () => {
    clear();
    handlers.onRestored();
  };

  canvas.addEventListener('webglcontextlost', onLost as EventListener);
  canvas.addEventListener('webglcontextrestored', onRestored as EventListener);

  return () => {
    clear();
    canvas.removeEventListener('webglcontextlost', onLost as EventListener);
    canvas.removeEventListener('webglcontextrestored', onRestored as EventListener);
  };
}

/**
 * Dispatches a synthetic context-loss sequence against a canvas for tests and
 * the manual "Simulate context loss" control. Returns true when the canvas
 * supports the WEBGL_lose_context extension.
 */
export function simulateContextLoss(canvas: HTMLCanvasElement): boolean {
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  if (!gl) return false;
  const lose = (gl as WebGLRenderingContext).getExtension('WEBGL_lose_context');
  if (!lose) return false;
  lose.loseContext();
  // Restore shortly after so the app can demonstrate recovery.
  setTimeout(() => lose.restoreContext(), 500);
  return true;
}
