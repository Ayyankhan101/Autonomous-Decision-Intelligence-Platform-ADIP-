import { describe, expect, it } from 'vitest';
import type { DecisionRecord } from '../types/api';
import type { HistoryListResponse, HistoryRow } from '../types/history';
import {
  EMPTY_TEXT,
  EXPORT_COLUMNS,
  NO_LIST_FILTERS,
  ORIGIN_LABEL,
  adviceText,
  clampOffset,
  csvCell,
  dateProblem,
  emptyKind,
  fetchAllRows,
  finalDecision,
  narrowed,
  newestOfCase,
  pageText,
  priorityOf,
  rowTitle,
  signedBy,
  toCsv,
  toHistoryFilters,
  withBom,
  unitsText,
} from './history';

const row = (over: Partial<HistoryRow> = {}): HistoryRow => ({
  uid: 'r1.dec-1',
  run: 'r1',
  current_run: true,
  decision_id: 'dec-1',
  incident_id: 'inc-1',
  recorded_at: '2026-12-25T09:00:00Z',
  decided_at: '2026-09-27T10:00:00Z',
  origin: 'demo',
  laya_mode: 'mock',
  incident_type: 'fire',
  zone: 'north',
  state: 'AUTO_APPROVED',
  priority: 'HIGH',
  policy_result: 'allowed',
  laya_status: 'ok',
  laya_priority: 'HIGH',
  laya_needs_human: false,
  override_type: null,
  override_by: null,
  override_reason: null,
  unit_ids: [],
  supersedes: null,
  latest: true,
  case_state: 'open',
  closed_how: null,
  ...over,
});

describe('CSV export', () => {
  it('puts a quote before a text that a spreadsheet would run as a formula', () => {
    for (const bad of ['=SUM(A1)', '+1', '-1', '@cmd', '\tx', '\rx']) {
      expect(csvCell(bad)).toBe(`"'${bad}"`);
    }
    expect(csvCell('fire in the north')).toBe('"fire in the north"');
  });

  it('keeps commas, quotes and line breaks inside one cell', () => {
    expect(csvCell('say "stop", now\nplease')).toBe('"say ""stop"", now\nplease"');
  });

  it('writes a missing value as an empty cell, not the word null', () => {
    expect(csvCell(null)).toBe('""');
    expect(csvCell(undefined)).toBe('""');
    expect(csvCell(false)).toBe('"false"');
  });

  it('writes a header, then one line for each record with units joined', () => {
    const text = toCsv([
      row({ unit_ids: ['fire-01', 'fire-02'], override_reason: '=HYPERLINK("http://x")', override_by: 'ayesha' }),
    ]);
    const [header, line, end] = text.split('\r\n');
    expect(header).toBe(EXPORT_COLUMNS.map((name) => `"${name}"`).join(','));
    expect(line).toContain('"fire-01; fire-02"');
    expect(line).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(line).toContain('"true"');
    expect(end).toBe('');
  });

  it('exports every field of a row, so nothing the screen shows is left out of the file', () => {
    expect(new Set(EXPORT_COLUMNS)).toEqual(new Set(Object.keys(row())));
  });
});

describe('filters', () => {
  it('sends only what was set, and asks for the current run by default', () => {
    expect(toHistoryFilters(NO_LIST_FILTERS)).toEqual({ run: 'current' });
    expect(
      toHistoryFilters({ ...NO_LIST_FILTERS, thisRun: false, q: '  inc-4 ', type: 'fire', zone: 'east', human: 'yes', from: '2026-12-01' }),
    ).toEqual({ q: 'inc-4', type: 'fire', zone: 'east', human: 'yes', from: '2026-12-01' });
  });

  it('refuses a range that ends before it starts', () => {
    expect(dateProblem({ ...NO_LIST_FILTERS, from: '2026-12-10', to: '2026-12-09' })).toMatch(/after/);
    expect(dateProblem({ ...NO_LIST_FILTERS, from: '2026-12-10', to: '2026-12-10' })).toBeNull();
    expect(dateProblem({ ...NO_LIST_FILTERS, from: '2026-12-10' })).toBeNull();
    expect(dateProblem({ ...NO_LIST_FILTERS, from: '10/12/2026' })).toMatch(/date/i);
  });

  it('has words for each kind of empty list, and never says "no records" when only this run is empty', () => {
    expect(Object.keys(EMPTY_TEXT).sort()).toEqual(['no_match', 'nothing', 'nothing_in_run']);
    expect(EMPTY_TEXT.nothing_in_run.title).toMatch(/this run/);
    expect(EMPTY_TEXT.nothing_in_run.body).toMatch(/earlier runs/);
    expect(EMPTY_TEXT.nothing.title).not.toMatch(/run/);
  });

  it('tells "nothing yet" from "nothing matches", and does not claim an empty history when only this run is empty', () => {
    expect(emptyKind(NO_LIST_FILTERS)).toBe('nothing_in_run');
    expect(emptyKind({ ...NO_LIST_FILTERS, thisRun: false })).toBe('nothing');
    expect(emptyKind({ ...NO_LIST_FILTERS, zone: 'east' })).toBe('no_match');
    expect(emptyKind({ ...NO_LIST_FILTERS, thisRun: false, q: 'x' })).toBe('no_match');
  });
});

describe('paging', () => {
  it('says which records are on the page', () => {
    expect(pageText(120, 50, 50)).toBe('51 to 100 of 120');
    expect(pageText(7, 0, 7)).toBe('1 to 7 of 7');
    expect(pageText(0, 0, 0)).toBe('No records');
  });

  it('moves back to the last page when the list shrinks under the reader', () => {
    expect(clampOffset(120, 100)).toBe(100);
    expect(clampOffset(100, 100)).toBe(50);
    expect(clampOffset(0, 100)).toBe(0);
    expect(clampOffset(30, 0)).toBe(0);
  });
});

const page = (rows: HistoryRow[], total: number, offset: number): HistoryListResponse => ({ rows, total, limit: 500, offset });
const many = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => row({ uid: `r1.dec-${from + index}`, decision_id: `dec-${from + index}` }));

describe('export paging', () => {
  it('asks for every page in turn and returns all rows', async () => {
    const calls: number[] = [];
    const result = await fetchAllRows(async (offset, limit) => {
      calls.push(offset);
      expect(limit).toBe(500);
      return page(many(offset, Math.min(500, 1200 - offset)), 1200, offset);
    });
    expect(calls).toEqual([0, 500, 1000]);
    expect(result.rows).toHaveLength(1200);
    expect(result.truncated).toBe(false);
  });

  it('keeps one copy of a row that moved to the next page while a new decision arrived', async () => {
    // A new decision at the front pushes dec-2 from page 1 onto page 2.
    const pages = [page(many(0, 3), 6, 0), page(many(2, 3), 7, 3), page(many(5, 1), 7, 6)];
    let at = 0;
    const result = await fetchAllRows(async () => pages[at++], { limit: 3 });
    expect(result.rows.map((r) => r.decision_id)).toEqual(['dec-0', 'dec-1', 'dec-2', 'dec-3', 'dec-4', 'dec-5']);
    expect(result.truncated).toBe(false);
  });

  it('stops on an empty page instead of looping when the total is wrong', async () => {
    let asked = 0;
    const result = await fetchAllRows(async () => {
      asked += 1;
      return page(asked === 1 ? many(0, 2) : [], 99, 0);
    });
    expect(asked).toBe(2);
    expect(result.rows).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });

  it('stops at the cap and says that not everything was taken', async () => {
    const result = await fetchAllRows(async (offset) => page(many(offset, 500), 5000, offset), { cap: 1000 });
    expect(result.rows).toHaveLength(1000);
    expect(result.total).toBe(5000);
    expect(result.truncated).toBe(true);
  });
});

describe('row wording', () => {
  it('writes Laya\'s own proposal, and "No advice" when it has none', () => {
    expect(adviceText(row({ laya_priority: 'CRITICAL', laya_needs_human: true }))).toEqual({
      text: 'Critical, asks for a person',
      note: null,
    });
    expect(adviceText(row({ laya_needs_human: false })).text).toBe('High, does not ask for a person');
    expect(adviceText(row({ laya_needs_human: null })).text).toBe('High');
    expect(adviceText(row({ laya_status: null, laya_priority: null, laya_needs_human: null }))).toEqual({ text: 'No advice', note: null });
    expect(adviceText(row({ laya_status: 'timeout', laya_priority: null }))).toEqual({ text: 'No advice', note: 'Laya status: timeout' });
  });

  it('does not show a priority that Laya gave in a failed answer', () => {
    expect(adviceText(row({ laya_status: 'invalid_response', laya_priority: 'HIGH' })).text).toBe('No advice');
  });

  it('names the final decision after the person when one signed, and after policy otherwise', () => {
    expect(finalDecision(row({ policy_result: 'held' }))).toMatchObject({ text: 'Held for a person', tone: 'amber', replaced: false });
    expect(finalDecision(row({ policy_result: 'held', override_type: 'ASSIGN_RESOURCES', override_by: 'sara' }))).toMatchObject({
      text: 'Approved a response',
      tone: 'blue',
    });
    expect(finalDecision(row({ policy_result: 'held', latest: false })).replaced).toBe(true);
  });

  it('shows who signed, and nobody for a record that policy made', () => {
    expect(signedBy(row({ override_by: 'sara' }))).toBe('sara');
    expect(signedBy(row())).toBe('None');
  });

  it('lists units in capitals, or says that none was sent', () => {
    expect(unitsText(row({ unit_ids: ['amb-01', 'amb-02'] }))).toBe('AMB-01, AMB-02');
    expect(unitsText(row())).toBe('No unit');
  });

  it('does not invent a type or a zone for a report that could not be read', () => {
    expect(rowTitle(row())).toBe('Fire, North');
    expect(rowTitle(row({ incident_type: null, zone: null, policy_result: 'rejected' }))).toBe('Unreadable report');
    expect(rowTitle(row({ incident_type: null, zone: 'east', policy_result: 'allowed' }))).toBe('Type not known, East');
  });
});

describe('opening a case', () => {
  it('takes the newest record of exactly this incident in the current run', () => {
    const rows = [
      row({ uid: 'a', incident_id: 'inc-10', latest: true }),
      row({ uid: 'b', incident_id: 'inc-1', latest: false, recorded_at: '2026-12-25T09:00:00Z' }),
      row({ uid: 'c', incident_id: 'inc-1', latest: true, recorded_at: '2026-12-25T09:05:00Z' }),
      row({ uid: 'd', incident_id: 'inc-1', latest: true, current_run: false }),
    ];
    expect(newestOfCase(rows, 'inc-1')?.uid).toBe('c');
    expect(newestOfCase(rows, 'inc-2')).toBeNull();
  });

  it('falls back to the newest time when no row says that it is the latest', () => {
    const rows = [
      row({ uid: 'b', latest: false, recorded_at: '2026-12-25T09:00:00Z' }),
      row({ uid: 'c', latest: false, recorded_at: '2026-12-25T09:05:00Z' }),
    ];
    expect(newestOfCase(rows, 'inc-1')?.uid).toBe('c');
  });
});

describe('what a filter does to the numbers', () => {
  it('knows when a filter other than "This run only" narrows the records', () => {
    expect(narrowed(NO_LIST_FILTERS)).toBe(false);
    expect(narrowed({ ...NO_LIST_FILTERS, thisRun: false })).toBe(false);
    expect(narrowed({ ...NO_LIST_FILTERS, human: 'yes' })).toBe(true);
    expect(narrowed({ ...NO_LIST_FILTERS, q: '  ' })).toBe(false);
    expect(narrowed({ ...NO_LIST_FILTERS, from: '2026-12-01' })).toBe(true);
  });
});

describe('priority', () => {
  it('shows none for a report that was refused and of which nobody changed the priority, because policy stores Low there without deciding it', () => {
    expect(priorityOf(row({ policy_result: 'rejected', priority: 'LOW' }))).toBeNull();
    expect(priorityOf(row({ policy_result: 'rejected', priority: 'LOW', override_type: 'DISMISS_INCIDENT' }))).toBeNull();
    expect(priorityOf(row({ policy_result: 'rejected', priority: 'LOW', override_type: 'CHANGE_PRIORITY' }))).toBe('LOW');
    expect(priorityOf(row({ policy_result: 'held', priority: 'HIGH' }))).toBe('HIGH');
    expect(priorityOf(row({ policy_result: 'rejected', priority: 'HIGH', override_type: 'MARK_DATA_UNTRUSTED' }))).toBe('HIGH');
  });

  it('shows none for a hold after a model failure, unless a person changed the priority', () => {
    const degraded = { state: 'MODEL_DEGRADED' as const, policy_result: 'held' as const, priority: 'LOW' as const };
    expect(priorityOf(row(degraded))).toBeNull();
    expect(priorityOf(row({ ...degraded, priority: 'HIGH' }))).toBe('HIGH');
    expect(priorityOf(row({ ...degraded, override_type: 'CHANGE_PRIORITY' }))).toBe('LOW');
    expect(priorityOf(row({ ...degraded, policy_result: 'allowed' }))).toBe('LOW');
  });

  it('asks the severity model when the decision is known', () => {
    const severity = (status: string) => ({ signals: { severity: { status } } }) as unknown as DecisionRecord;
    const held = { state: 'MODEL_DEGRADED' as const, policy_result: 'held' as const, priority: 'LOW' as const };
    expect(priorityOf(row(held), severity('ok'))).toBe('LOW');
    expect(priorityOf(row({ ...held, state: 'OVERRIDE_ACTIVE', override_type: 'MARK_DATA_UNTRUSTED' }), severity('error'))).toBeNull();
  });
});

describe('words for where a case came from', () => {
  it('calls a simulated-feed run a demo run, because a person can also type a report in it', () => {
    expect(ORIGIN_LABEL.demo).toBe('Demo run');
  });
});

describe('the file of a CSV export', () => {
  it('starts with a byte order mark, so that a spreadsheet reads Urdu and Pashto text', () => {
    expect(withBom('"a"')).toBe('\uFEFF"a"');
    expect(toCsv([row()]).startsWith('\uFEFF')).toBe(false);
  });
});
