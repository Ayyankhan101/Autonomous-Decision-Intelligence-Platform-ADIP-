import { INCIDENT_TYPE_LABEL, RESOURCE_TYPE_LABEL } from '../components/ops/opsData';
import type { Count, Duration, AnalyticsResponse } from '../types/history';
import { ORIGIN_LABEL, PRIORITY_WORD, POLICY_TONE, type StatusTone } from './history';
import { POLICY_RESULT_LABEL } from './historyText';

/** Under this many samples a number is written with "small sample" next to it. */
export const SMALL_SAMPLE = 5;
export const NO_SAMPLE = 'No simulated trip yet';

/** One row of a bar chart. `value` is null when there is no sample: such a row has no bar, only its text. */
export interface ChartRow {
  key: string;
  label: string;
  value: number | null;
  /** The one number at the tip of the bar. */
  text: string;
  n: number | null;
  /** Small text under the label. */
  sub: string;
  /** What hover and focus add. The table view carries all of it too. */
  tip: string;
  /** A status colour. Only the policy results have one. Everything else uses the one colour of magnitude. */
  tone: StatusTone | null;
  /** A lighter bar behind this one, on the same scale. */
  track: number | null;
  /** The whole, not one of its parts. */
  whole?: boolean;
}

export function spanText(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  if (whole < 60) return `${whole} s`;
  if (whole < 3600) return whole % 60 ? `${Math.floor(whole / 60)} min ${whole % 60} s` : `${whole / 60} min`;
  const minutes = Math.floor((whole % 3600) / 60);
  return minutes ? `${Math.floor(whole / 3600)} h ${minutes} min` : `${whole / 3600} h`;
}

/** "n = 12 cases", or "n = 4 cases, small sample". */
export const nLine = (n: number, noun: string | null) =>
  `n = ${n}${noun ? ' ' + noun : ''}${n > 0 && n < SMALL_SAMPLE ? ', small sample' : ''}`;
/** A sample of none has its own words on the row, so it is not called small. */
export const sampleText = (n: number) => nLine(n, null);

export const sumOf = (counts: readonly Count[]) => counts.reduce((total, { n }) => total + n, 0);

// ---------- durations ----------
const PART_LABEL: [key: string, label: string][] = [
  ['report_to_decision', 'Report to decision'],
  ['decision_to_dispatch', 'Decision to dispatch'],
  ['travel', 'Travel'],
  ['on_scene', 'On scene'],
  ['report_to_close', 'Whole case, report to close'],
];
const ZONE_ORDER = ['north', 'south', 'east', 'west', 'central'];
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function durationRow(d: Duration, label: string, whole = false): ChartRow {
  const has = d.n > 0 && d.mean_s != null;
  const range = [
    d.median_s != null && `Median ${spanText(d.median_s)}`,
    d.min_s != null && d.max_s != null && `Shortest ${spanText(d.min_s)}, longest ${spanText(d.max_s)}`,
    d.min_s != null && d.max_s == null && `Shortest ${spanText(d.min_s)}`,
    d.min_s == null && d.max_s != null && `Longest ${spanText(d.max_s)}`,
  ].filter(Boolean);
  const tip = has ? [`Average ${spanText(d.mean_s!)}`, ...range, sampleText(d.n)].join('. ') : `${NO_SAMPLE}. ${sampleText(d.n)}`;
  return {
    key: d.key,
    label,
    value: has ? d.mean_s : null,
    text: has ? spanText(d.mean_s!) : NO_SAMPLE,
    n: d.n,
    sub: sampleText(d.n),
    tip,
    tone: null,
    track: null,
    ...(whole && { whole }),
  };
}

/** In the order of a case. Report to close is the whole of the others, so it is flagged and drawn apart. */
export function partRows(parts: readonly Duration[]): ChartRow[] {
  const known = PART_LABEL.flatMap(([key, label]) => {
    const part = parts.find((item) => item.key === key);
    return part ? [durationRow(part, label, key === 'report_to_close')] : [];
  });
  const rest = parts.filter((part) => !PART_LABEL.some(([key]) => key === part.key));
  return [...known, ...rest.map((part) => durationRow(part, capital(part.key.replaceAll('_', ' '))))];
}

export function zoneRows(travel: readonly Duration[]): ChartRow[] {
  const rank = (key: string) => (ZONE_ORDER.includes(key) ? ZONE_ORDER.indexOf(key) : ZONE_ORDER.length);
  return [...travel].sort((a, b) => rank(a.key) - rank(b.key)).map((zone) => durationRow(zone, capital(zone.key)));
}

// ---------- counts ----------
export interface Vocabulary {
  key: string;
  label: string;
  tone?: StatusTone;
}

export const POLICY_KEYS: Vocabulary[] = (['allowed', 'held', 'escalated', 'rejected'] as const).map((key) => ({
  key,
  label: POLICY_RESULT_LABEL[key],
  tone: POLICY_TONE[key],
}));
export const TYPE_KEYS: Vocabulary[] = Object.entries(INCIDENT_TYPE_LABEL).map(([key, label]) => ({ key, label }));
/** From the highest. */
export const PRIORITY_KEYS: Vocabulary[] = (['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((key) => ({ key, label: PRIORITY_WORD[key] }));

/**
 * A fixed list of kinds is shown whole, in a fixed order, so a kind with no record reads as the real
 * zero that it is. A kind that the page does not know comes after the others.
 */
export function countRows(counts: readonly Count[], vocabulary: readonly Vocabulary[]): ChartRow[] {
  const sum = sumOf(counts);
  const known = new Set(vocabulary.map(({ key }) => key));
  const all: Vocabulary[] = [...vocabulary, ...counts.filter(({ key }) => !known.has(key)).map(({ key }) => ({ key, label: key.replaceAll('_', ' ') }))];
  return all.map(({ key, label, tone }) => {
    const n = counts.find((count) => count.key === key)?.n ?? 0;
    return { key, label, value: n, text: String(n), n, sub: '', tip: `${n} of ${sum}`, tone: tone ?? null, track: null };
  });
}

/** Only the days that have records. The key is the real UTC date, so the order is the order of the text. */
export function dayRows(counts: readonly Count[]): ChartRow[] {
  const sum = sumOf(counts);
  return [...counts]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map(({ key, n }) => ({ key, label: key, value: n, text: String(n), n, sub: '', tip: `${n} of ${sum}, stored on ${key}`, tone: null, track: null }));
}

// ---------- units ----------
const plural = (n: number) => (n === 1 ? '1 unit' : `${n} units`);

export function unitRows(units: AnalyticsResponse['units_now']): ChartRow[] {
  const order = Object.keys(RESOURCE_TYPE_LABEL);
  const rank = (type: string) => (order.includes(type) ? order.indexOf(type) : order.length);
  return [...units]
    .sort((a, b) => rank(a.type) - rank(b.type))
    .map(({ type, total, in_use, offline }) => ({
      key: type,
      label: RESOURCE_TYPE_LABEL[type] ?? type,
      value: in_use,
      text: `${in_use} of ${total}`,
      n: total,
      sub: plural(total),
      tip: `${in_use} in use and ${offline} offline, out of ${plural(total)}.`,
      tone: null,
      track: total,
    }));
}

// ---------- summary ----------
/** The real dates (UTC) of the first and the last record that matches. */
export function periodText(first: string | null, last: string | null): string {
  if (!first || !last) return 'No records';
  const from = first.slice(0, 10);
  const to = last.slice(0, 10);
  return from === to ? from : `${from} to ${to}`;
}

/** Where the matching records came from. Null when nothing is known. */
export function originText(counts: readonly Count[]): string | null {
  const parts = counts.filter(({ n }) => n > 0).map(({ key, n }) => `${ORIGIN_LABEL[key as keyof typeof ORIGIN_LABEL] ?? key} ${n}`);
  return parts.length ? parts.join(', ') : null;
}
