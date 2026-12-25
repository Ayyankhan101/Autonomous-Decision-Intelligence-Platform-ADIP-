import { useEffect, useRef, useState } from 'react';
import { loadError } from '../lib/loadError';
import { repeatLoad, type RepeatLoad } from '../lib/repeatLoad';

export interface Load<T> {
  /** The answer for the current key. A failed refresh keeps it, so show `error` next to it. */
  data: T | null;
  /** The answer that was on screen before, possibly for another key. Only for a dimmed view while loading. */
  last: T | null;
  error: string | null;
  loading: boolean;
  retry: () => void;
}

/**
 * Loads one thing outside the dashboard poll. A new `key` is another thing and starts empty. A new
 * `version` loads the same thing again, after a request that still runs, and keeps the old answer
 * until the new one is there.
 */
export function useLoad<T>(key: string | null, load: (signal: AbortSignal) => Promise<T>, version: string | number = 0): Load<T> {
  const [answer, setAnswer] = useState<{ key: string; data: T | null; error: string | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef({ load, version });
  const running = useRef<{ loader: RepeatLoad; version: string | number } | null>(null);
  useEffect(() => {
    latest.current = { load, version };
  });
  useEffect(() => {
    if (key === null) return;
    const loader = repeatLoad(
      (signal) => latest.current.load(signal),
      (data) => setAnswer({ key, data, error: null }),
      (failure) => setAnswer((old) => ({ key, data: old?.key === key ? old.data : null, error: loadError(failure) })),
    );
    running.current = { loader, version: latest.current.version };
    return () => {
      loader.stop();
      running.current = null;
    };
  }, [key, attempt]);
  useEffect(() => {
    if (!running.current || running.current.version === version) return;
    running.current.version = version;
    running.current.loader.again();
  }, [version]);

  const own = answer?.key === key ? answer : null;
  return {
    data: own?.data ?? null,
    last: answer?.data ?? null,
    error: own?.error ?? null,
    loading: key !== null && !own,
    retry: () => setAttempt((count) => count + 1),
  };
}

/** The live state can change several times a second. A record page asks the backend again at most this often. */
export const RELOAD_MS = 4000;

/** Follows `value`, but changes at most once in `ms`. The newest value is never lost. */
export function useThrottled<T>(value: T, ms: number): T {
  const [shown, setShown] = useState(value);
  const last = useRef(0);
  useEffect(() => {
    if (value === shown) return;
    const timer = setTimeout(() => {
      last.current = Date.now();
      setShown(value);
    }, Math.max(0, last.current + ms - Date.now()));
    return () => clearTimeout(timer);
  }, [value, shown, ms]);
  return shown;
}
