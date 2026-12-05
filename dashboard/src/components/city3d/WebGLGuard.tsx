import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RootState } from '@react-three/fiber';
import {
  MAX_RECOVERY_ATTEMPTS,
  bindContextLossHandlers,
  detectWebGL,
  simulateContextLoss,
  type WebGLStatus,
} from '../../sim/webgl';

interface WebGLGuardProps {
  /** Renders the R3F canvas. `canvasKey` forces a fresh context on recovery. */
  children: (args: { onCreated: (state: RootState) => void; canvasKey: number }) => React.ReactNode;
  /** Rendered when WebGL is unavailable or unrecoverably lost. */
  fallback: (reason: string, retry: () => void) => React.ReactNode;
  /** Notifies the host of status transitions (used for banners/telemetry). */
  onStatusChange?: (status: WebGLStatus) => void;
}

/**
 * Owns the lifecycle of the WebGL context:
 *   - initial capability detection (`detectWebGL`)
 *   - `webglcontextlost` (with preventDefault so restore is possible)
 *   - `webglcontextrestored` -> remount a fresh context
 *   - unrecoverable loss after N attempts -> sticky 2D fallback + manual retry
 */
export const WebGLGuard: React.FC<WebGLGuardProps> = ({
  children,
  fallback,
  onStatusChange,
}) => {
  const capability = useMemo(() => detectWebGL(), []);
  const [status, setStatus] = useState<WebGLStatus>(
    capability.supported ? 'ok' : 'unavailable',
  );
  const [canvasKey, setCanvasKey] = useState(0);
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null);
  const attemptsRef = useRef(0);
  const detachRef = useRef<(() => void) | null>(null);

  const remount = useCallback(() => setCanvasKey((k) => k + 1), []);

  const updateStatus = useCallback(
    (next: WebGLStatus) => {
      setStatus(next);
      onStatusChange?.(next);
    },
    [onStatusChange],
  );

  const handleCreated = useCallback(
    (state: RootState) => {
      detachRef.current?.();
      const canvas = state.gl.domElement;
      setCanvasEl(canvas);
      // A fresh context was created successfully.
      updateStatus('ok');
      detachRef.current = bindContextLossHandlers(canvas, {
        onLost: () => updateStatus('lost'),
        onRestored: () => {
          attemptsRef.current = 0;
          remount();
        },
        onFailed: () => {
          if (attemptsRef.current < MAX_RECOVERY_ATTEMPTS) {
            attemptsRef.current += 1;
            remount();
          } else {
            updateStatus('failed');
          }
        },
      });
    },
    [remount, updateStatus],
  );

  // Detach listeners on unmount.
  useEffect(() => {
    return () => {
      detachRef.current?.();
      detachRef.current = null;
    };
  }, []);

  const showFallback = status === 'unavailable' || status === 'failed';

  const handleRetry = useCallback(() => {
    attemptsRef.current = 0;
    updateStatus('ok');
    remount();
  }, [remount, updateStatus]);

  if (showFallback) {
    const reason =
      status === 'unavailable'
        ? capability.reason ?? 'WebGL is not available in this browser'
        : 'WebGL context was lost and could not be recovered';
    return <>{fallback(reason, handleRetry)}</>;
  }

  return (
    <>
      {children({ onCreated: handleCreated, canvasKey })}

      {status === 'lost' && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-2 bg-slate-950/85 backdrop-blur-sm font-mono text-center px-6">
          <div className="w-6 h-6 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin" />
          <div className="text-cyan-300 text-xs font-bold tracking-widest">
            WEBGL CONTEXT LOST — RECOVERING…
          </div>
        </div>
      )}

      {/* Manual recovery test hook: only meaningful while a live context exists. */}
      {status === 'ok' && canvasEl && (
        <button
          type="button"
          onClick={() => simulateContextLoss(canvasEl)}
          className="absolute top-2.5 left-2.5 z-10 hud-panel px-2 py-1 rounded-md text-[9px] font-mono text-slate-400 hover:text-cyan-300 border border-slate-700/60 transition-all"
          title="Simulate a WebGL context loss to test recovery"
        >
          TEST CONTEXT LOSS
        </button>
      )}
    </>
  );
};
