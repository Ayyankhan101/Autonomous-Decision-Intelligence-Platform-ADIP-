import { describe, expect, it } from 'vitest';
import { arrange, type Label } from './labels';

const label = (kind: Label['kind'], rank: number, x: number, y = 100, text = ''): Label => ({ el: { textContent: text } as HTMLElement, kind, rank, x, y });
const looks = (labels: Label[]) => {
  const out = arrange(labels);
  return labels.map((one) => out.find((item) => item.label === one)!.look);
};

describe('labels that would cover each other', () => {
  it('shows every label that has room', () => {
    expect(looks([label('pin', 3, 0), label('pin', 4, 100), label('badge', 7, 200), label('name', 9, 400, 100, 'Old city')])).toEqual(['full', 'full', 'full', 'full']);
  });
  it('makes the less urgent of two pins a dot, whatever their order', () => {
    expect(looks([label('pin', 5, 10), label('pin', 2, 0)])).toEqual(['dot', 'full']);
  });
  it('never shrinks the selected incident', () => {
    expect(looks([label('pin', 2, 0), label('pin', 0, 5)])).toEqual(['dot', 'full']);
  });
  it('hides a place name or a badge under a pin', () => {
    expect(looks([label('name', 8, 20, 100, 'North Sector'), label('pin', 4, 0), label('badge', 7, 6)])).toEqual(['hidden', 'full', 'hidden']);
  });
  it('always shows the details of the vehicle that was picked', () => {
    expect(looks([label('pin', 0, 0, 70), label('chip', 1, 0, 100)])).toEqual(['full', 'full']);
  });
});
