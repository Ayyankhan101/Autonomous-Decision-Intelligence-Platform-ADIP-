import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Tells whether a request is running. `late` is true when one has run for longer than `delay` ms, so that a
 * check that takes a moment does not flash grey, while a slow one never leaves an old result looking current.
 */
export function useBusy(delay: number) {
  const pending = useRef(0);
  const [running, setRunning] = useState(false);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => setLate(true), delay);
    return () => clearTimeout(timer);
  }, [running, delay]);
  const track = useCallback(<T,>(run: () => Promise<T>): Promise<T> => {
    pending.current += 1;
    setRunning(true);
    return run().finally(() => {
      pending.current -= 1;
      if (pending.current === 0) {
        setRunning(false);
        setLate(false);
      }
    });
  }, []);
  return { running, late, track };
}
