import { describe, expect, it } from 'vitest';
import { chipClasses, THEMES } from './opsTheme';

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
  it('light and dark expose identical cls key sets', () => {
    expect(Object.keys(THEMES.light.cls).sort()).toEqual(Object.keys(THEMES.dark.cls).sort());
    for (const k of CLS_KEYS) {
      expect(THEMES.light.cls).toHaveProperty(k);
      expect(THEMES.dark.cls).toHaveProperty(k);
    }
  });

  it('chipClasses composes tone + shared chrome', () => {
    const c = chipClasses('dark', 'good');
    expect(c).toContain('emerald');
    expect(c).toContain('inline-flex');
    const l = chipClasses('light', 'bad');
    expect(l).toContain('rose');
  });
});
