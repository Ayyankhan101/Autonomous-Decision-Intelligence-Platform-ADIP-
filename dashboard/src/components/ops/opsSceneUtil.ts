/**
 * Motion preference, shared by the 3D city and the Presenter. It must not import three.js:
 * the Presenter loads this file up front, and three.js stays in the lazy chunk of the 3D city.
 */
import { useEffect, useState } from 'react';

/** Reduced-motion respect for spins/strobes/pulses and camera flights. */
export function useReducedMotion(): boolean {
  const [rm, setRm] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const fn = () => setRm(mq.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);
  return rm;
}
