import { create } from 'zustand';

/**
 * Visual playback clock.
 *
 * This tracks *animation* time only. It is deliberately independent of the
 * authoritative backend simulation clock (`StatePayload.simulated_time`) and
 * the per-decision `decision_time_simulated`. Pausing this clock must never
 * mutate backend state, and advancing it must never call the API.
 *
 * Time domains kept distinct:
 *   - backend sim time   -> `state.simulated_time` (server-owned)
 *   - decision time      -> `decision.decision_time_simulated` (server-owned)
 *   - visual playback    -> this module (client-owned, pausable)
 */
export interface PlaybackClockState {
  /** When true, visual animations freeze. Backend state is untouched. */
  paused: boolean;
  /** Visual playback speed multiplier (does not affect backend). */
  speed: number;
  /** Monotonic visual time in seconds since last reset. */
  elapsed: number;
  /** Set by the R3F frame driver; guarded so only one driver ticks. */
  tick: (deltaSeconds: number) => void;
  pause: () => void;
  resume: () => void;
  toggle: () => void;
  setSpeed: (speed: number) => void;
  reset: () => void;
}

const MAX_DELTA = 0.1; // clamp hitches so a long tab-blur doesn't jump the clock

export const usePlaybackClock = create<PlaybackClockState>((set, get) => ({
  paused: false,
  speed: 1,
  elapsed: 0,

  tick: (deltaSeconds) => {
    const { paused, speed, elapsed } = get();
    if (paused) return;
    const clamped = Math.min(Math.max(deltaSeconds, 0), MAX_DELTA);
    set({ elapsed: elapsed + clamped * speed });
  },

  pause: () => set({ paused: true }),
  resume: () => set({ paused: false }),
  toggle: () => set((s) => ({ paused: !s.paused })),
  setSpeed: (speed) => set({ speed: Math.min(Math.max(speed, 0.1), 4) }),
  reset: () => set({ elapsed: 0 }),
}));

/**
 * Read current visual elapsed time without subscribing (avoids re-render).
 * Call inside `useFrame` for smooth per-frame animation.
 */
export function peekPlaybackElapsed(): number {
  return usePlaybackClock.getState().elapsed;
}
