import { describe, expect, it } from 'vitest';
import { chipClasses, mixHex, THEMES } from './opsTheme';

const SCENE_KEYS = [
  'background',
  'fog',
  'ground',
  'road',
  'roadLine',
  'district',
  'districtEdge',
  'building',
  'buildingRoof',
  'window',
  'tree',
  'trunk',
  'urban',
  'accent',
  'ambient',
  'sun',
] as const;

const CLS_KEYS = [
  'page',
  'card',
  'cardSoft',
  'heading',
  'text',
  'subtext',
  'faint',
  'divider',
  'zebraOdd',
  'input',
  'iconBtn',
  'iconBtnActive',
  'chipBase',
  'mono',
  'sceneChip',
  'bar',
  'barFill',
] as const;

describe('opsTheme', () => {
  it('light and dark expose identical scene key sets', () => {
    expect(Object.keys(THEMES.light.scene).sort()).toEqual(Object.keys(THEMES.dark.scene).sort());
    for (const k of SCENE_KEYS) {
      expect(THEMES.light.scene).toHaveProperty(k);
      expect(THEMES.dark.scene).toHaveProperty(k);
    }
  });

  it('light and dark expose identical cls key sets', () => {
    expect(Object.keys(THEMES.light.cls).sort()).toEqual(Object.keys(THEMES.dark.cls).sort());
    for (const k of CLS_KEYS) {
      expect(THEMES.light.cls).toHaveProperty(k);
      expect(THEMES.dark.cls).toHaveProperty(k);
    }
  });

  it('scene values use exactly the names the scene spec expects', () => {
    const names = Object.keys(THEMES.light.scene).sort();
    expect(names.filter((n) => n.toLowerCase().includes('shadow')).length).toBe(0);
    expect(Object.keys(THEMES.light.scene)).toContain('emissiveWindows');
    expect(Object.keys(THEMES.dark.scene)).toContain('emissiveWindows');
  });

  it('scene hex colors are parseable #rrggbb (flags booleans excluded)', () => {
    for (const theme of [THEMES.light, THEMES.dark]) {
      for (const [k, v] of Object.entries(theme.scene)) {
        if (typeof v !== 'string') continue; // shadows / emissiveWindows flags
        expect(v, `${theme.name}.${k}`).toMatch(/^#[0-9a-fA-F]{6}$/);
      }
    }
  });

  it('chipClasses composes tone + shared chrome', () => {
    const c = chipClasses('dark', 'good');
    expect(c).toContain('emerald');
    expect(c).toContain('inline-flex');
    const l = chipClasses('light', 'bad');
    expect(l).toContain('rose');
  });

  it('mixHex interpolates and clamps', () => {
    expect(mixHex('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mixHex('#000000', '#ffffff', 1)).toBe('#ffffff');
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixHex('#000000', '#ffffff', 5)).toBe('#ffffff'); // clamp high
    expect(mixHex('#000000', '#ffffff', -2)).toBe('#000000'); // clamp low
  });
});
