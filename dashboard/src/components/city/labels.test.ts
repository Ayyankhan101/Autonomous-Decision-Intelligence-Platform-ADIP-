import { describe, expect, it } from 'vitest';
import { STATION_LIFT, arrange, chipBelow, groupText, nameSpots, vehicleAt, type Label } from './labels';

const label = (kind: Label['kind'], rank: number, x: number, y = 100, text = ''): Label => ({ el: { textContent: text } as HTMLElement, kind, rank, x, y, spots: [] });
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
  it('keeps the label of a way clear of a pin', () => {
    expect(looks([label('pin', 0, 0), label('way', 2, 0, 140)])).toEqual(['full', 'hidden']);
  });
  it('hides the label of a way that would cover another one, and keeps the one to take', () => {
    expect(looks([label('way', 3, 60), label('way', 2, 0), label('way', 3, 0, 160)])).toEqual(['hidden', 'full', 'full']);
  });
  it('moves the label of a way to its next free place, and hides it only when there is none', () => {
    const chip = label('chip', 1, 0, 100);
    const way = { ...label('way', 2, 0, 90), spots: [{ x: 40, y: 90 }, { x: 300, y: 90 }, { x: 600, y: 90 }] };
    const placed = (labels: Label[]) => arrange(labels).find((item) => item.label.kind === 'way')!;
    expect(placed([chip, way])).toMatchObject({ look: 'full', x: 300, y: 90 });
    expect(placed([chip, { ...way, spots: [{ x: 40, y: 90 }] }]).look).toBe('hidden');
  });
  it('gives the way to take a place that leaves room for the others', () => {
    const taken = { ...label('way', 2, 0), spots: [{ x: 300, y: 100 }, { x: 600, y: 100 }] };
    const at = (labels: Label[]) => labels.map((one) => arrange(labels).find((item) => item.label === one)!).map(({ look, x }) => (look === 'full' ? x : look));
    // The other one has only the first place of the way to take.
    expect(at([taken, label('way', 3, 20)])).toEqual([300, 20]);
    // Nothing leaves room for the other one: the way to take keeps its best place.
    expect(at([{ ...taken, spots: [] }, label('way', 3, 20)])).toEqual([0, 'hidden']);
  });
  it('shows stations that would cover each other as one, with all of them in it', () => {
    const [first, second, far] = [label('station', 8, 0), label('station', 8, 12), label('station', 8, 200)];
    const out = arrange([first, second, far]);
    expect(out.find((item) => item.label === first)).toMatchObject({ look: 'full', group: [first, second] });
    expect(out.find((item) => item.label === second)!.look).toBe('hidden');
    expect(out.find((item) => item.label === far)).toMatchObject({ look: 'full', group: [far] });
  });
  it('lets an incident cover a station, and moves the sign of a group to a place that is free', () => {
    expect(looks([label('station', 8, 0), label('pin', 4, 0)])).toEqual(['hidden', 'full']);
    const [first, second] = [label('station', 8, 0), label('station', 8, 20)];
    expect(arrange([first, second, label('pin', 4, -12)]).find((item) => item.label === first)).toMatchObject({ look: 'full', x: 20, group: [first, second] });
  });
  it('moves the name of a place out of the way of a station', () => {
    const name = (y: number) => ({ ...label('name', 9, 0, y, 'North Sector'), spots: nameSpots({ x: 0, y }) });
    const lookOf = (labels: Label[]) => arrange(labels).find((item) => item.label.kind === 'name')!;
    // The name of the station itself, at the place that its sign points to.
    expect(lookOf([label('station', 8, 0, 100 - STATION_LIFT), name(100)])).toMatchObject({ look: 'full', y: 108 });
    // A zone name right under the sign.
    expect(lookOf([label('station', 8, 0, 100), name(100)]).look).toBe('full');
  });
  it('says every station of a group to a screen reader', () => {
    expect(groupText(['Fire station, North Sector (simulated)'])).toBe('Fire station, North Sector (simulated)');
    expect(groupText(['A', 'B'])).toBe('2 stations: A; B');
  });
  it('always shows the details of the vehicle that was picked', () => {
    expect(looks([label('pin', 0, 0, 70), label('chip', 1, 0, 100)])).toEqual(['full', 'full']);
  });
});

describe('chipBelow: the details of a vehicle do not cover its route', () => {
  it('puts them below the vehicle when the incident is higher in the picture', () => {
    expect(chipBelow(false, { y: 300 }, { y: 100 })).toBe(true);
    expect(chipBelow(true, { y: 300 }, { y: 500 })).toBe(false);
  });
  it('does not jump up and down when both are about as high', () => {
    for (const was of [true, false]) for (const y of [290, 300, 310]) expect(chipBelow(was, { y: 300 }, { y })).toBe(was);
  });
  it('keeps them above a vehicle without an incident', () => {
    expect(chipBelow(true, { y: 300 }, null)).toBe(false);
  });
});

describe('the vehicle under the mouse', () => {
  const unit = (id: string, x: number, px: number, onTrip = false) => ({ id, onTrip, seen: { x, y: 100, px } });
  it('is the nearest one', () => {
    expect(vehicleAt(108, 100, [unit('amb-01', 100, 30), unit('amb-02', 110, 30)])).toBe('amb-02');
  });
  it('is nobody when the mouse is too far away, or when nothing is in the picture', () => {
    expect(vehicleAt(140, 100, [unit('amb-01', 100, 30)])).toBeNull();
    expect(vehicleAt(100, 100, [{ id: 'amb-01', onTrip: true, seen: null }])).toBeNull();
  });
  it('is not a parked one that is only a speck', () => {
    expect(vehicleAt(100, 100, [unit('amb-01', 100, 4)])).toBeNull();
  });
  it('can be a speck when that one is on a trip: a pin may hide its label', () => {
    expect(vehicleAt(104, 100, [unit('fire-03', 100, 4, true)])).toBe('fire-03');
  });
});
