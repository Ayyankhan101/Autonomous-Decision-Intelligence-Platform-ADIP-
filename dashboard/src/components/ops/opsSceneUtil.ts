/**
 * Scene-side utilities that must live outside OpsScene.tsx so the component
 * file stays components-only for React fast refresh.
 */
import { useEffect, useState } from 'react';
import * as THREE from 'three';
import type { RootState } from '@react-three/fiber';

/** Reduced-motion respect for spins/strobes/pulses. */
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

let capturedR3F: RootState | null = null;

/** R3F root state holder (imperative re-framing; used by OpsView plumbing). */
export function getR3FState(): RootState | null {
  return capturedR3F;
}

/** Used by the in-canvas StateCapture to publish each frame's root state. */
export function setR3FState(state: RootState): void {
  capturedR3F = state;
}

/** Lerp camera zoom toward `goal`; returns true while still settling.
 * Lives in this helper (not the component) so the R3F component stays free
 * of direct camera-mutation lint noise — isolated three.js idiom. */
export function approachZoom(cam: THREE.OrthographicCamera, goal: number, dt: number): boolean {
  const k = 1 - Math.exp(-6 * dt);
  const next = cam.zoom + (goal - cam.zoom) * k;
  cam.zoom = next;
  cam.updateProjectionMatrix();
  if (Math.abs(next - goal) < 0.05) {
    cam.zoom = goal;
    cam.updateProjectionMatrix();
    return false;
  }
  return true;
}
