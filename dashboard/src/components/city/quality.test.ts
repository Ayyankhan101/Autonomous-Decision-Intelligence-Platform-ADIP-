import { describe, expect, it } from 'vitest';
import { qualitySettings } from './quality';

describe('graphics quality', () => {
  it('low turns off shadows and lowers the pixel ratio', () => {
    const low = qualitySettings('low', 2);
    expect(low.shadows).toBe(false);
    expect(low.pixelRatio).toBeLessThan(qualitySettings('medium', 2).pixelRatio);
    expect(low.pixelRatio).toBeLessThan(1);
  });

  it('medium and high draw shadows, high at a finer ratio', () => {
    expect(qualitySettings('medium', 2).shadows).toBe(true);
    expect(qualitySettings('high', 2).shadows).toBe(true);
    expect(qualitySettings('high', 2).pixelRatio).toBeGreaterThan(qualitySettings('medium', 2).pixelRatio);
    expect(qualitySettings('high', 2).shadowSize).toBeGreaterThan(qualitySettings('medium', 2).shadowSize);
  });

  it('never asks for more pixels than the screen has', () => {
    expect(qualitySettings('high', 1).pixelRatio).toBe(1);
    expect(qualitySettings('medium', 1).pixelRatio).toBe(1);
    expect(qualitySettings('low', 0.5).pixelRatio).toBe(0.5);
    expect(qualitySettings('high', 0).pixelRatio).toBe(1);
  });
});
