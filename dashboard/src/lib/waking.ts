/** The time between a failed question and the next one. */
export const WAKE_GAP_MS = 2000;
/** No new question starts after this time. The last one can still take the time limit of one request. */
export const WAKE_LIMIT_MS = 120_000;

/**
 * The free server of the public demo sleeps when nobody visits, and the first request wakes it. Until it has
 * started, a request gets no answer in time, or the gateway in front of it answers 502 or 504. A 503 comes
 * from the server itself, which then runs but is busy.
 */
export function mayBeWaking(failure: unknown): boolean {
  if (failure instanceof DOMException) return failure.name === 'TimeoutError';
  return failure instanceof Error && /^\[50[24]\]/.test(failure.message);
}

/** Asks again while the server may still be starting. `onWaking` runs once, at the first such failure. */
export async function askWhileWaking<T>(ask: () => Promise<T>, signal: AbortSignal, onWaking: () => void): Promise<T> {
  const start = Date.now();
  for (let first = true; ; first = false) {
    try {
      return await ask();
    } catch (failure) {
      if (signal.aborted || !mayBeWaking(failure) || Date.now() - start + WAKE_GAP_MS > WAKE_LIMIT_MS) throw failure;
      if (first) onWaking();
    }
    await new Promise((resolve) => setTimeout(resolve, WAKE_GAP_MS));
    signal.throwIfAborted();
  }
}
