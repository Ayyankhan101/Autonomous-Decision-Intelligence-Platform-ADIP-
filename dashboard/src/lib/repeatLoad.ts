export interface RepeatLoad {
  /** Load again. A running request is not stopped: the next one starts after its answer. */
  again: () => void;
  stop: () => void;
}

/**
 * Loads now, and again on request. Stopping a slow request for each change would mean that it never
 * ends while the simulation moves, so at most one request runs and at most one waits.
 */
export function repeatLoad<T>(load: (signal: AbortSignal) => Promise<T>, onData: (data: T) => void, onError: (failure: unknown) => void): RepeatLoad {
  const control = new AbortController();
  const { signal } = control;
  let running = false;
  let waiting = false;

  const run = () => {
    running = true;
    waiting = false;
    const done = (report: () => void) => {
      if (signal.aborted) return;
      running = false;
      report();
      if (waiting) run();
    };
    load(signal).then(
      (data) => done(() => onData(data)),
      (failure: unknown) => done(() => onError(failure)),
    );
  };
  run();

  return {
    again() {
      if (signal.aborted) return;
      if (running) waiting = true;
      else run();
    },
    stop: () => control.abort(),
  };
}
