import type { OpsQuality } from '../ops/opsStore';

export interface QualitySettings {
  shadows: boolean;
  pixelRatio: number;
  /** Side of the shadow map in pixels. */
  shadowSize: number;
}

/** Low draws no shadows and fewer pixels. High is the look of the approved mockup. */
export function qualitySettings(quality: OpsQuality, devicePixelRatio: number): QualitySettings {
  const ratio = devicePixelRatio > 0 ? devicePixelRatio : 1;
  switch (quality) {
    case 'low':
      return { shadows: false, pixelRatio: Math.min(ratio, 0.8), shadowSize: 0 };
    case 'medium':
      return { shadows: true, pixelRatio: Math.min(ratio, 1), shadowSize: 1024 };
    default:
      return { shadows: true, pixelRatio: Math.min(ratio, 1.5), shadowSize: 2048 };
  }
}
