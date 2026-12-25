/**
 * What to do on a computer that draws slowly (software drawing, no graphics chip). One frame can take
 * seconds there, and the page cannot be clicked. The rule is pure: the scene feeds it the time between frames.
 */
import type { OpsQuality } from '../ops/opsStore';

/** A frame that takes longer than this is slow. */
export const SLOW_MS = 250;
/** This many slow frames in a row lower the quality by one step. */
export const SLOW_RUN = 3;
/** A frame this slow counts as a whole run alone: waiting for three of them would take a minute. */
export const VERY_SLOW_MS = 1000;
/** With crawl on, motion that nobody asked for is drawn once a second. */
export const CRAWL_MS = 1000;

const STEP_DOWN: Record<OpsQuality, OpsQuality | null> = { high: 'medium', medium: 'low', low: null };

export interface PerfState {
  slow: number;
  /** Low quality is still slow: decorative motion is drawn once a second. */
  crawl: boolean;
}
export const newPerf = (): PerfState => ({ slow: 0, crawl: false });

/**
 * Judges one frame. Returns the lower quality to switch to, or null. A quality that the person chose by hand
 * (`mayLower` false) is kept. At low quality that is still slow, `crawl` turns on and stays on until the
 * state is renewed, because at one frame a second speed cannot be measured any more.
 */
export function judgeFrame(state: PerfState, ms: number, quality: OpsQuality, mayLower: boolean): { lower: OpsQuality | null } {
  if (ms <= SLOW_MS) {
    state.slow = 0;
    return { lower: null };
  }
  state.slow += ms >= VERY_SLOW_MS ? SLOW_RUN : 1;
  if (state.slow < SLOW_RUN) return { lower: null };
  state.slow = 0;
  const next = STEP_DOWN[quality];
  if (next === null) state.crawl = true;
  return { lower: next !== null && mayLower ? next : null };
}

/** Least milliseconds between two frames. The camera is never held back. */
export const frameGap = (crawl: boolean, cameraBusy: boolean) => (crawl && !cameraBusy ? CRAWL_MS : 32);
