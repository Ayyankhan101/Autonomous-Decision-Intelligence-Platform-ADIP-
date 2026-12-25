import { useEffect, useState } from 'react';

/** A number that goes up every `ms` while the tab is visible, and once when the tab comes back. */
export function useVisibleTick(ms: number): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      clearInterval(timer);
      timer = undefined;
    };
    const start = () => {
      stop();
      timer = setInterval(() => setTick((count) => count + 1), ms);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') return stop();
      setTick((count) => count + 1);
      start();
    };
    if (document.visibilityState === 'visible') start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [ms]);
  return tick;
}
