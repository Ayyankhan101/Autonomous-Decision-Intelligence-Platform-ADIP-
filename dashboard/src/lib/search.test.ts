import { describe, expect, it } from 'vitest';
import type { DecisionRecord, IncidentRecord, Resource } from '../types/api';
import type { ChainRow, HistoryRow } from '../types/history';
import { buildCases } from './cases';
import {
  auditResults,
  buildGroups,
  decisionResults,
  flatten,
  groupHeading,
  isSearchShortcut,
  matchesTerm,
  noMatch,
  pageUrl,
  searchIncidents,
  searchPages,
  searchUnits,
  shortcutLabel,
  stepActive,
  type Remote,
} from './search';

const incident = (id: string, more: Partial<IncidentRecord> = {}) =>
  ({
    incident_id: id,
    incident_type: 'fire',
    zone: 'north',
    lifecycle: 'validated',
    validation_status: 'valid',
    first_seen_simulated: '2026-09-27T10:00:00Z',
    latest_simulated: '2026-09-27T10:00:00Z',
    source_ids: ['s1'],
    report_count: 1,
    assigned_resource_ids: [],
    notes: null,
    ...more,
  }) as IncidentRecord;
const decision = (id: string, state: DecisionRecord['state'], more: Partial<DecisionRecord> = {}) =>
  ({
    decision_id: 'dec-' + id,
    incident_id: id,
    state,
    priority: 'HIGH',
    dry_run: false,
    matched_rules: [],
    assigned_resource_ids: [],
    signals: { severity: { status: 'ok' }, data_quality: { reasons: [] } },
    ...more,
  }) as unknown as DecisionRecord;
const unit = (id: string, incidentId: string | null, status: Resource['status'] = 'assigned', type: Resource['type'] = 'fire_truck') =>
  ({ resource_id: id, type, zone: 'north', status, assigned_incident_id: incidentId }) as Resource;

const row = (n: number, more: Partial<HistoryRow> = {}) =>
  ({ uid: `run1:dec-${n}`, decision_id: `dec-${n}`, incident_id: `inc-${n}`, policy_result: 'held', current_run: true, ...more }) as HistoryRow;
const chainRow = (n: number, entry: ChainRow['entry']): ChainRow => ({ position: n, entry, entry_id: `aud-${n}`, result: 'ok' });

describe('matching a term', () => {
  it('needs every word, in any order, ignoring case', () => {
    expect(matchesTerm(['Fire, North', 'inc-1'], 'north FIRE')).toBe(true);
    expect(matchesTerm(['Fire, North', 'inc-1'], 'fire south')).toBe(false);
    expect(matchesTerm(['Fire', null, undefined], '  ')).toBe(true);
  });
});

describe('pages', () => {
  it('lists the pages for an empty term and the sections too once there is a term', () => {
    expect(searchPages('')).toHaveLength(7);
    const hits = searchPages('audit chain');
    expect(hits.map((hit) => hit.title)).toContain('Audit chain');
    expect(hits.find((hit) => hit.title === 'Audit chain')?.to).toEqual({ kind: 'page', tab: 'audit', params: { tab: 'chain' } });
  });

  it('builds the address of a page without keeping the sections of the old one', () => {
    expect(pageUrl('http://x/dashboard?view=history&record=r1&tab=reports', 'audit', { tab: 'chain' })).toBe('/dashboard?view=audit&tab=chain');
    expect(pageUrl('http://x/dashboard?view=history&case=a', 'settings')).toBe('/dashboard?view=settings');
  });
});

describe('live incidents and units', () => {
  const cases = buildCases(
    [incident('a'), incident('b', { incident_type: 'flood', zone: 'south' }), incident('c', { validation_status: 'hard_rejected', source_ids: [] })],
    [decision('a', 'HOLD_FOR_HUMAN'), decision('b', 'AUTO_APPROVED')],
    [],
  );

  it('finds an incident by id, type, zone or status, and opens it', () => {
    const north = searchIncidents(cases, 'fire north');
    expect(north.total).toBe(1);
    expect(north.results[0]).toMatchObject({ title: 'Fire, North', detail: 'a · Awaiting review', to: { kind: 'incident', id: 'a' } });
    expect(searchIncidents(cases, 'awaiting review').results.map((hit) => hit.id)).toEqual(['incident:a']);
    expect(searchIncidents(cases, 'b').results.map((hit) => hit.id)).toContain('incident:b');
  });

  it('never matches or shows the made-up type and zone of an unreadable report', () => {
    expect(searchIncidents(cases, 'fire').results.map((hit) => hit.id)).not.toContain('incident:c');
    const unreadable = searchIncidents(cases, 'unreadable');
    expect(unreadable.results[0].title).toBe('Unreadable report');
  });

  it('counts every match but lists only the first few', () => {
    const many = buildCases(Array.from({ length: 9 }, (_, n) => incident('i' + n)), [], []);
    const found = searchIncidents(many, 'fire', 4);
    expect(found.total).toBe(9);
    expect(found.results).toHaveLength(4);
  });

  it('opens the incident of a deployed unit and the unit itself when it is free', () => {
    const units = [unit('fire-01', 'a'), unit('amb-01', null, 'available', 'ambulance'), unit('amb-02', 'zzz', 'available', 'ambulance')];
    expect(searchUnits(units, 'fire').results[0]).toMatchObject({ title: 'Fire Truck FIRE-01', to: { kind: 'incident', id: 'a' } });
    expect(searchUnits(units, 'ambulance').results.map((hit) => hit.to)).toEqual([
      { kind: 'unit', id: 'amb-01' },
      { kind: 'unit', id: 'amb-02' },
    ]);
  });
});

describe('stored decisions and audit records', () => {
  it('opens a stored decision and says when it is from an earlier run', () => {
    const [now, earlier] = decisionResults([row(1), row(2, { current_run: false })]);
    expect(now).toMatchObject({ id: 'decision:run1:dec-1', title: 'dec-1', to: { kind: 'page', tab: 'history', params: { record: 'run1:dec-1' } } });
    expect(now.detail).toBe('inc-1 · Held for a person');
    expect(earlier.detail).toBe('inc-2 · Held for a person · earlier run');
  });

  it('opens the audit chain, and says when a record cannot be read', () => {
    const entry = { entry_id: 'aud-1', action: 'OVERRIDE_APPLIED', decision_id: 'dec-1' } as ChainRow['entry'];
    const [good, bad] = auditResults([chainRow(1, entry), chainRow(2, null)]);
    expect(good).toMatchObject({ title: 'aud-1', detail: 'override applied · dec-1', to: { kind: 'page', tab: 'audit', params: { tab: 'chain' } } });
    expect(bad).toMatchObject({ title: 'aud-2', detail: 'Cannot be read' });
  });
});

describe('groups', () => {
  const cases = buildCases([incident('a')], [decision('a', 'HOLD_FOR_HUMAN')], []);
  const idle: Remote<never> = { state: 'idle' };
  const none = { cases: [], resources: [] };

  it('shows only the pages for an empty term', () => {
    const groups = buildGroups({ term: '', cases, resources: [], decisions: idle, audit: idle });
    expect(groups.map((group) => group.id)).toEqual(['pages']);
    expect(noMatch(groups, '')).toBe(false);
  });

  it('puts groups in a fixed order with their counts', () => {
    const groups = buildGroups({
      term: 'xq',
      cases,
      resources: [unit('xq-unit', null, 'available')],
      decisions: { state: 'done', rows: [row(1), row(2)], total: 14 },
      audit: { state: 'done', rows: [chainRow(1, null)], total: 1 },
    });
    expect(groups.map((group) => group.id)).toEqual(['units', 'decisions', 'audit']);
    expect(groupHeading(groups[1])).toBe('Decisions, 2 of 14');
    expect(groupHeading(groups[2])).toBe('Audit records, 1');
    expect(flatten(groups)).toHaveLength(4);
  });

  it('says "No match" only when every group has answered with nothing', () => {
    const answered = buildGroups({ term: 'zzzz', ...none, decisions: { state: 'done', rows: [], total: 0 }, audit: { state: 'done', rows: [], total: 0 } });
    expect(noMatch(answered, 'zzzz')).toBe(true);
    const waiting = buildGroups({ term: 'zzzz', ...none, decisions: { state: 'loading' }, audit: { state: 'done', rows: [], total: 0 } });
    expect(noMatch(waiting, 'zzzz')).toBe(false);
    expect(waiting.find((group) => group.id === 'decisions')?.status).toBe('loading');
  });

  it('keeps the reason when a group cannot be read, and does not call that "No match"', () => {
    const groups = buildGroups({
      term: 'zzzz',
      ...none,
      decisions: { state: 'done', rows: [], total: 0 },
      audit: { state: 'error', message: 'Your role does not allow this.' },
    });
    expect(groups.find((group) => group.id === 'audit')).toMatchObject({ status: 'error', message: 'Your role does not allow this.' });
    expect(noMatch(groups, 'zzzz')).toBe(false);
  });

  it('moves the active result with the arrow keys and stops at both ends', () => {
    const flat = [{ id: 'a' }, { id: 'b' }, { id: 'c' }] as ReturnType<typeof flatten>;
    expect(stepActive(flat, 'a', 1)).toBe('b');
    expect(stepActive(flat, 'c', 1)).toBe('c');
    expect(stepActive(flat, 'a', -1)).toBe('a');
    expect(stepActive(flat, 'gone', 1)).toBe('b');
    expect(stepActive([], null, 1)).toBeNull();
  });
});

describe('the shortcut', () => {
  const key = (more: Partial<Parameters<typeof isSearchShortcut>[0]> = {}) => ({
    key: 'k',
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    isComposing: false,
    ...more,
  });

  it('is Ctrl+K elsewhere and Cmd+K on a Mac', () => {
    expect(isSearchShortcut(key({ ctrlKey: true }), { mac: false, inField: false })).toBe(true);
    expect(isSearchShortcut(key({ metaKey: true }), { mac: true, inField: false })).toBe(true);
    expect(isSearchShortcut(key({ key: 'K', ctrlKey: true }), { mac: false, inField: true })).toBe(true);
  });

  it('leaves Ctrl+K to a text field on a Mac, where it deletes to the end of the line', () => {
    expect(isSearchShortcut(key({ ctrlKey: true }), { mac: true, inField: true })).toBe(false);
    expect(isSearchShortcut(key({ ctrlKey: true }), { mac: true, inField: false })).toBe(true);
    expect(isSearchShortcut(key({ metaKey: true }), { mac: true, inField: true })).toBe(true);
  });

  it('ignores other keys, extra modifiers, a handled key and text composition', () => {
    const plain = { mac: false, inField: false };
    expect(isSearchShortcut(key({ ctrlKey: true, key: 'j' }), plain)).toBe(false);
    expect(isSearchShortcut(key(), plain)).toBe(false);
    expect(isSearchShortcut(key({ ctrlKey: true, shiftKey: true }), plain)).toBe(false);
    expect(isSearchShortcut(key({ ctrlKey: true, altKey: true }), plain)).toBe(false);
    expect(isSearchShortcut(key({ ctrlKey: true, metaKey: true }), plain)).toBe(false);
    expect(isSearchShortcut(key({ ctrlKey: true, defaultPrevented: true }), plain)).toBe(false);
    expect(isSearchShortcut(key({ ctrlKey: true, isComposing: true }), plain)).toBe(false);
  });

  it('writes the shortcut for the platform', () => {
    expect(shortcutLabel(true)).toBe('⌘K');
    expect(shortcutLabel(false)).toBe('Ctrl K');
  });
});
