import { describe, expect, it } from 'vitest';
import type { Count, Duration } from '../types/history';
import {
  NO_SAMPLE,
  PRIORITY_KEYS,
  POLICY_KEYS,
  TYPE_KEYS,
  countRows,
  dayRows,
  nLine,
  originText,
  partRows,
  periodText,
  spanText,
  unitRows,
  zoneRows,
} from './historyCharts';

const dur = (key: string, n: number, mean: number | null, extra: Partial<Duration> = {}): Duration => ({
  key,
  n,
  mean_s: mean,
  median_s: mean,
  min_s: mean,
  max_s: mean,
  ...extra,
});

describe('a part without a sample', () => {
  it('says that no simulated trip exists yet, not that no case has finished', () => {
    expect(NO_SAMPLE).toBe('No simulated trip yet');
  });
});

describe('time text', () => {
  it('writes seconds, minutes and hours without a decimal', () => {
    expect(spanText(0)).toBe('0 s');
    expect(spanText(42)).toBe('42 s');
    expect(spanText(59.6)).toBe('1 min');
    expect(spanText(130)).toBe('2 min 10 s');
    expect(spanText(3600)).toBe('1 h');
    expect(spanText(3700)).toBe('1 h 1 min');
    expect(spanText(-5)).toBe('0 s');
  });
});

describe('average time for each part', () => {
  it('follows the order of the case, whatever order the backend used, and sets the whole case apart', () => {
    const rows = partRows([
      dur('report_to_close', 8, 600),
      dur('travel', 8, 130),
      dur('report_to_decision', 8, 2),
      dur('on_scene', 8, 300),
      dur('decision_to_dispatch', 8, 5),
    ]);
    expect(rows.map((row) => row.key)).toEqual(['report_to_decision', 'decision_to_dispatch', 'travel', 'on_scene', 'report_to_close']);
    expect(rows.map((row) => row.whole ?? false)).toEqual([false, false, false, false, true]);
    expect(rows[2]).toMatchObject({ label: 'Travel', value: 130, text: '2 min 10 s', n: 8, sub: 'n = 8' });
  });

  it('gives no bar and no zero for a part without a sample', () => {
    const [row] = partRows([dur('travel', 0, null)]);
    expect(row).toMatchObject({ value: null, text: NO_SAMPLE, n: 0 });
    expect(row.sub).toBe('n = 0');
    expect(partRows([dur('travel', 3, null)])[0].value).toBeNull();
  });

  it('says "small sample" in words under 5 samples, and not from 5', () => {
    expect(partRows([dur('travel', 4, 90)])[0].sub).toBe('n = 4, small sample');
    expect(partRows([dur('travel', 5, 90)])[0].sub).toBe('n = 5');
  });

  it('puts the median and the range in the tooltip, and leaves out what is missing', () => {
    const [row] = partRows([dur('travel', 6, 130, { median_s: 120, min_s: 60, max_s: 300 })]);
    expect(row.tip).toBe('Average 2 min 10 s. Median 2 min. Shortest 1 min, longest 5 min. n = 6');
    expect(partRows([dur('travel', 6, 130, { median_s: null, min_s: null, max_s: null })])[0].tip).toBe('Average 2 min 10 s. n = 6');
  });

  it('keeps a part that it does not know, after the known ones', () => {
    expect(partRows([dur('mystery_step', 6, 10), dur('travel', 6, 10)]).map((row) => row.key)).toEqual(['travel', 'mystery_step']);
  });
});

describe('travel by zone', () => {
  it('lists the zones in a fixed order with capital letters', () => {
    const rows = zoneRows([dur('central', 6, 10), dur('north', 6, 20), dur('east', 0, null)]);
    expect(rows.map((row) => row.label)).toEqual(['North', 'East', 'Central']);
    expect(rows[1].text).toBe(NO_SAMPLE);
  });
});

describe('counts', () => {
  const counts = (...pairs: [string, number][]): Count[] => pairs.map(([key, n]) => ({ key, n }));

  it('keeps the order of the policy results and gives a count that is missing as zero', () => {
    const rows = countRows(counts(['rejected', 1], ['allowed', 7]), POLICY_KEYS);
    expect(rows.map((row) => [row.label, row.value])).toEqual([
      ['Allowed', 7],
      ['Held for a person', 0],
      ['No unit was free', 0],
      ['Report not used', 1],
    ]);
    expect(rows.map((row) => row.tone)).toEqual(['green', 'amber', 'red', 'grey']);
  });

  it('uses one colour for types and priorities, and orders the priorities from the highest', () => {
    const types = countRows(counts(['fire', 2]), TYPE_KEYS);
    expect(types.map((row) => row.tone)).toEqual([null, null, null, null]);
    expect(types.map((row) => row.label)).toEqual(['Road Accident', 'Fire', 'Flood', 'Traffic Surge']);
    expect(countRows([], PRIORITY_KEYS).map((row) => row.label)).toEqual(['Critical', 'High', 'Medium', 'Low']);
  });

  it('shows a key that it does not know, after the others', () => {
    const rows = countRows(counts(['alien', 3], ['fire', 1]), TYPE_KEYS);
    expect(rows.at(-1)).toMatchObject({ key: 'alien', label: 'alien', value: 3 });
  });

  it('puts days in date order, not in order of size', () => {
    const rows = dayRows(counts(['2026-12-24', 9], ['2026-12-22', 2], ['2026-12-23', 5]));
    expect(rows.map((row) => row.label)).toEqual(['2026-12-22', '2026-12-23', '2026-12-24']);
  });

  it('states n on every chart, with "small sample" under 5', () => {
    expect(nLine(12, 'cases')).toBe('n = 12 cases');
    expect(nLine(12, null)).toBe('n = 12');
    expect(nLine(3, 'decisions')).toBe('n = 3 decisions, small sample');
    expect(nLine(0, null)).toBe('n = 0');
  });
});

describe('units in use now', () => {
  it('shows how many are in use out of all, in a fixed order, with the total as the track', () => {
    const rows = unitRows([
      { type: 'fire_truck', total: 4, in_use: 1, offline: 0 },
      { type: 'ambulance', total: 6, in_use: 2, offline: 1 },
    ]);
    expect(rows.map((row) => row.label)).toEqual(['Ambulance', 'Fire Truck']);
    expect(rows[0]).toMatchObject({ value: 2, track: 6, text: '2 of 6', sub: '6 units' });
    expect(rows[0].tip).toBe('2 in use and 1 offline, out of 6 units.');
  });
});

describe('page summary', () => {
  it('writes the real dates between which records were stored, or says there are none', () => {
    expect(periodText('2026-12-22T08:00:00Z', '2026-12-24T23:59:00Z')).toBe('2026-12-22 to 2026-12-24');
    expect(periodText('2026-12-22T08:00:00Z', '2026-12-22T09:00:00Z')).toBe('2026-12-22');
    expect(periodText(null, null)).toBe('No records');
  });

  it('names where the records came from, and leaves out a source with none', () => {
    expect(originText([{ key: 'demo', n: 12 }, { key: 'live_feed', n: 0 }, { key: 'entered', n: 3 }])).toBe('Demo run 12, Entered by a person 3');
    expect(originText([])).toBeNull();
  });
});
