/**
 * The honest movement rule of the 3D view (it was `useRoadPose` in the old scene).
 * A unit is drawn between two consecutive server samples only. It never goes past the latest sample,
 * never moves while the simulation is stopped, and never shows an arrival before the server says so.
 */

/** Seconds that a unit takes to move from one server sample to the next. The page asks every 1.5 s: a shorter blend would stop before the next sample comes. */
export const BLEND_SECONDS = 1.8;

export interface BlendState {
  key: string;
  from: number;
  to: number;
  elapsed: number;
  /** Distance that is drawn now, along the track. */
  distance: number;
}

export interface BlendGoal {
  /** Changes when the case, the decision, the session or the direction of the trip changes. */
  key: string;
  /** Distance of the latest server sample along the track. */
  target: number;
}

export const newBlend = (): BlendState => ({ key: '', from: 0, to: 0, elapsed: 0, distance: 0 });

/**
 * Advances one frame. Returns the distance to draw, or null when the server point is to be used as it is
 * (no goal: motion is reduced, or the unit has no trip). A step of zero seconds holds the vehicle where it is drawn.
 */
export function stepBlend(state: BlendState, goal: BlendGoal | null, dt: number): number | null {
  if (!goal) {
    state.key = '';
    return null;
  }
  if (state.key !== goal.key || goal.target < state.to) {
    state.key = goal.key;
    state.from = state.to = state.distance = goal.target;
  } else if (goal.target !== state.to) {
    state.from = state.distance;
    state.to = goal.target;
    state.elapsed = 0;
  }
  state.elapsed = Math.min(BLEND_SECONDS, state.elapsed + dt);
  state.distance =
    state.elapsed >= BLEND_SECONDS ? state.to : state.from + ((state.to - state.from) * state.elapsed) / BLEND_SECONDS;
  return state.distance;
}

/** True while the drawn distance still has to reach the latest sample, so the scene must keep drawing frames. */
export const blending = (state: BlendState) => state.key !== '' && state.distance !== state.to;
