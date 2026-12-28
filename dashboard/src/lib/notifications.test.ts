import { describe, expect, it } from 'vitest';
import type { AuditEntry, DecisionRecord, ExecutionSnapshot, FeedsResponse, IncidentRecord, Resource, StatePayload } from '../types/api';
import { buildCases } from './cases';
import {
  MAX_NOTICES,
  announcement,
  deriveNotifications,
  dropEnded,
  clearRead,
  loadRead,
  readKey,
  saveRead,
  unreadCount,
  type Notice,
  type NoticeInput,
} from './notifications';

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
    decision_time_simulated: '2026-09-27T10:01:00Z',
    signals: { severity: { status: 'ok' }, data_quality: { reasons: [] } },
    ...more,
  }) as unknown as DecisionRecord;
const unit = (id: string, incidentId: string | null, status: Resource['status'] = 'assigned') =>
  ({ resource_id: id, type: 'fire_truck', zone: 'north', status, assigned_incident_id: incidentId }) as Resource;
const execution = (phase: string) =>
  ({ enabled: true, session: 3, units: [{ resource_id: 'fire-01', incident_id: 'a', phase }], events: [] }) as unknown as ExecutionSnapshot;
const state = (more: Partial<StatePayload> = {}) =>
  ({ simulated_time: '2026-09-27T10:05:00Z', feed_mode: 'mock', last_laya_status: 'ok', audit_write_failed: false, execution: { session: 3 }, ...more }) as StatePayload;
const entry = (n: number, action: string, incidentId: string | null, more: Partial<AuditEntry> = {}) =>
  ({
    entry_id: 'aud-' + n,
    entry_hash: 'hash-' + n,
    timestamp: `2026-09-27T10:0${n}:00Z`,
    actor: 'op-1',
    action,
    incident_id: incidentId,
    decision_id: null,
    ...more,
  }) as AuditEntry;

const input = (more: Partial<NoticeInput> = {}): NoticeInput => ({
  cases: [],
  resources: [],
  auditEntries: [],
  state: state(),
  feeds: null,
  isConnected: true,
  ...more,
});
const derive = (more: Partial<NoticeInput> = {}) => deriveNotifications(input(more));

describe('cases', () => {
  it('tells of a critical case once, with its status and a link to it', () => {
    const cases = buildCases([incident('a')], [decision('a', 'AUTO_APPROVED', { priority: 'CRITICAL' })], [unit('fire-01', 'a')]);
    const [notice, ...rest] = derive({ cases });
    expect(rest).toEqual([]);
    expect(notice).toMatchObject({
      id: 'critical:a@dec-a',
      kind: 'critical',
      title: 'Fire, North · a',
      body: 'Unit assigned',
      to: { kind: 'incident', id: 'a' },
    });
  });

  it('asks for a review when a person must act, and says only one thing when the case is also critical', () => {
    const held = buildCases([incident('a')], [decision('a', 'HOLD_FOR_HUMAN', { priority: 'MEDIUM' })], []);
    expect(derive({ cases: held })).toMatchObject([{ id: 'review:a@dec-a:held', kind: 'review', body: 'Awaiting review' }]);
    const critical = buildCases([incident('a')], [decision('a', 'HOLD_FOR_HUMAN', { priority: 'CRITICAL' })], []);
    expect(derive({ cases: critical })).toMatchObject([{ id: 'critical:a@dec-a:held', kind: 'critical', body: 'Awaiting review' }]);
  });

  it('shows a critical case as new again when it starts to need a person', () => {
    const decided = buildCases([incident('a')], [decision('a', 'AUTO_APPROVED', { priority: 'CRITICAL' })], [unit('fire-01', 'a')]);
    const stuck = buildCases([incident('a')], [decision('a', 'AUTO_APPROVED', { priority: 'CRITICAL' })], [unit('fire-01', 'a')], execution('route_unavailable'));
    expect(derive({ cases: decided })[0].id).toBe('critical:a@dec-a');
    expect(derive({ cases: stuck })[0].id).toBe('critical:a@dec-a:stuck');
  });

  it('puts a unit that cannot move under Unit and not under Review', () => {
    const cases = buildCases([incident('a')], [decision('a', 'AUTO_APPROVED')], [unit('fire-01', 'a')], execution('route_unavailable'));
    expect(derive({ cases })).toMatchObject([{ id: 'unit:a@dec-a:stuck', kind: 'unit', body: 'Unit not moving' }]);
  });

  it('names the units of a dispatch and says that a trip is simulated', () => {
    const idle = buildCases([incident('a')], [decision('a', 'AUTO_APPROVED')], [unit('fire-01', 'a')]);
    expect(derive({ cases: idle })).toMatchObject([{ kind: 'dispatch', title: 'Fire, North · a', body: 'Fire Truck FIRE-01 assigned' }]);
    const moving = buildCases([incident('a')], [decision('a', 'AUTO_APPROVED')], [unit('fire-01', 'a')], execution('travelling'));
    expect(derive({ cases: moving })[0].body).toBe('Fire Truck FIRE-01 on the way (simulated)');
  });

  it('says nothing about something that did not happen', () => {
    const cases = buildCases(
      [incident('assessing'), incident('closed', { lifecycle: 'resolved' }), incident('low')],
      [decision('closed', 'AUTO_APPROVED', { priority: 'CRITICAL' }), decision('low', 'AUTO_APPROVED', { priority: 'LOW' })],
      [],
    );
    expect(derive({ cases })).toEqual([]);
  });

  it('gives a new run a new id even when its incident has the same id', () => {
    const first = buildCases([incident('a')], [decision('a', 'HOLD_FOR_HUMAN')], []);
    const second = buildCases([incident('a')], [{ ...decision('a', 'HOLD_FOR_HUMAN'), decision_id: 'dec-other' }], []);
    expect(derive({ cases: first })[0].id).not.toBe(derive({ cases: second })[0].id);
    expect(derive({ cases: first })).toEqual(derive({ cases: first }));
  });
});

describe('units and system', () => {
  it('reports a unit that is offline, once for each run', () => {
    const [notice] = derive({ resources: [unit('fire-02', null, 'offline'), unit('fire-03', null, 'available')] });
    expect(notice).toMatchObject({
      id: 'now:3:unit:fire-02:offline',
      kind: 'unit',
      title: 'Fire Truck FIRE-02 is offline',
      body: 'North zone',
      to: { kind: 'unit', id: 'fire-02' },
    });
  });

  it('reports a lost backend, a failed audit write and an unusable Laya answer', () => {
    expect(derive({ isConnected: false })).toMatchObject([{ id: 'now:backend-offline', kind: 'system', to: { kind: 'page', tab: 'settings' } }]);
    expect(derive({ state: state({ audit_write_failed: true }) })).toMatchObject([
      { id: 'now:3:audit-write-failed', kind: 'system', to: { kind: 'page', tab: 'audit', params: { tab: 'chain' } } },
    ]);
    expect(derive({ state: state({ last_laya_status: 'invalid_response' }) })).toMatchObject([
      { id: 'now:laya:invalid_response', title: 'Laya gave no usable answer', body: 'Last status: invalid response.' },
    ]);
    expect(derive({ state: state({ last_laya_status: 'ok' }) })).toEqual([]);
    expect(derive({ state: null })).toEqual([]);
  });

  it('does not repeat the old state of the backend when it cannot be reached', () => {
    const notices = derive({ isConnected: false, state: state({ audit_write_failed: true, last_laya_status: 'timeout' }) });
    expect(notices.map((notice) => notice.id)).toEqual(['now:backend-offline']);
  });

  it('reports a feed that failed its last polls, and no other', () => {
    const feeds = {
      mode: 'live',
      feeds: [
        { name: 'weather', ok: false, consecutive_failures: 3 },
        { name: 'usgs', ok: true, consecutive_failures: 0 },
        { name: 'gdacs', ok: false, consecutive_failures: 0 },
      ],
    } as FeedsResponse;
    expect(derive({ feeds })).toMatchObject([
      { id: 'now:feed:weather', kind: 'system', title: 'weather feed failed its last polls', body: 'Failed 3 polls in a row. A feed only adds context.' },
    ]);
    // Beside a simulation the cards of the real feeds say it. The cases do not depend on them.
    expect(derive({ feeds: { ...feeds, mode: 'mock' } })).toEqual([]);
  });
});

describe('audit records', () => {
  const run = () => buildCases([incident('a')], [decision('a', 'HOLD_FOR_HUMAN')], []);

  it('lists the signed decisions, closed incidents and policy changes of this run, and no other record', () => {
    const notices = derive({
      cases: run(),
      auditEntries: [
        entry(4, 'POLICY_POSITION_SWITCHED', null),
        entry(3, 'DECISION_EMITTED', 'a', { decision_id: 'dec-a' }),
        entry(2, 'INCIDENT_RESOLVED', 'a', { decision_id: 'dec-a' }),
        entry(5, 'INCIDENT_RESOLVED', 'a', { decision_id: 'dec-a', actor: 'system' }),
        entry(6, 'REPORT_REJECTED', 'a', { decision_id: 'dec-a', actor: 'system' }),
        entry(1, 'OVERRIDE_APPLIED', 'a', { decision_id: 'dec-a' }),
        entry(0, 'OVERRIDE_APPLIED', 'a', { decision_id: 'dec-of-an-older-run' }),
      ],
    });
    expect(notices.filter((notice) => notice.kind === 'audit').map((notice) => notice.title)).toEqual([
      'A new report could not be read',
      'op-1 changed the policy position',
      'op-1 closed an incident',
      'op-1 signed a decision',
    ]);
    expect(notices.find((notice) => notice.id === 'audit:hash-1')).toMatchObject({ body: 'a', to: { kind: 'page', tab: 'audit', params: { tab: 'chain' } } });
  });

  it('does not take the signature of an earlier run for one of this run, although a replay uses the same incident id', () => {
    const notices = derive({
      cases: run(),
      auditEntries: [entry(2, 'OVERRIDE_APPLIED', 'a', { decision_id: 'dec-a' }), entry(1, 'POLICY_POSITION_SWITCHED', null, { timestamp: '2026-09-27T09:00:00Z' }), entry(0, 'OVERRIDE_APPLIED', 'a', { decision_id: 'dec-old' })],
    });
    expect(notices.filter((notice) => notice.kind === 'audit').map((notice) => notice.id)).toEqual(['audit:hash-2']);
  });

  it('leaves out a record of a sandbox run, which did not happen to the live case', () => {
    const notices = derive({
      cases: run(),
      auditEntries: [entry(2, 'OVERRIDE_APPLIED', 'a', { decision_id: 'dec-a', dry_run: true }), entry(1, 'OVERRIDE_APPLIED', 'a', { decision_id: 'dec-a' })],
    });
    expect(notices.filter((notice) => notice.kind === 'audit').map((notice) => notice.id)).toEqual(['audit:hash-1']);
  });
});

describe('order and size', () => {
  it('puts critical first, then review, unit, system, dispatch and audit', () => {
    const cases = buildCases(
      [incident('crit'), incident('held'), incident('moving')],
      [
        decision('crit', 'AUTO_APPROVED', { priority: 'CRITICAL' }),
        decision('held', 'HOLD_FOR_HUMAN'),
        decision('moving', 'AUTO_APPROVED'),
      ],
      [unit('fire-09', 'moving')],
    );
    const notices = derive({
      cases,
      isConnected: false,
      resources: [unit('fire-02', null, 'offline')],
      auditEntries: [entry(1, 'OVERRIDE_APPLIED', 'held', { decision_id: 'dec-held' })],
    });
    expect(notices.map((notice) => notice.kind)).toEqual(['critical', 'review', 'unit', 'system', 'dispatch', 'audit']);
  });

  it('shows the newest first inside one kind and never more than the limit', () => {
    const many = Array.from({ length: MAX_NOTICES + 10 }, (_, n) => incident('i' + n));
    const cases = buildCases(many, many.map((item) => decision(item.incident_id, 'AUTO_APPROVED', { priority: 'CRITICAL' })), []);
    expect(derive({ cases })).toHaveLength(MAX_NOTICES);
    const two = buildCases(
      [incident('old'), incident('new')],
      [
        decision('old', 'AUTO_APPROVED', { priority: 'CRITICAL', decision_time_simulated: '2026-09-27T10:01:00Z' }),
        decision('new', 'AUTO_APPROVED', { priority: 'CRITICAL', decision_time_simulated: '2026-09-27T10:04:00Z' }),
      ],
      [],
    );
    expect(derive({ cases: two }).map((notice) => notice.to)).toEqual([
      { kind: 'incident', id: 'new' },
      { kind: 'incident', id: 'old' },
    ]);
  });
});

describe('read marks', () => {
  const fake = () => {
    const data: Record<string, string> = {};
    return {
      data,
      getItem: (key: string) => data[key] ?? null,
      setItem: (key: string, value: string) => void (data[key] = value),
      removeItem: (key: string) => void delete data[key],
    };
  };

  it('removes the marks of the person who signs out, and only theirs', () => {
    const store = fake();
    saveRead(new Set(['inc-00001', 'sha256:abc']), store, 'alice');
    saveRead(new Set(['b']), store, 'bob');
    saveRead(new Set(['c']), store);
    clearRead(store, 'alice');
    expect(Object.keys(store.data)).not.toContain(readKey('alice'));
    expect(loadRead(store, 'alice').size).toBe(0);
    expect([...loadRead(store, 'bob')]).toEqual(['b']);
    expect([...loadRead(store)]).toEqual(['c']);
  });

  it('does not fail when the browser refuses the storage', () => {
    expect(() => clearRead(null, 'alice')).not.toThrow();
    expect(() => clearRead({ removeItem: () => { throw new Error('blocked'); } }, 'alice')).not.toThrow();
  });

  it('keeps what was read and finds it again', () => {
    const store = fake();
    saveRead(new Set(['a', 'b']), store);
    expect([...loadRead(store)]).toEqual(['a', 'b']);
  });

  it('keeps the marks of each person apart, also in the same browser', () => {
    const store = fake();
    saveRead(new Set(['a']), store, 'alice');
    saveRead(new Set(['b']), store, 'bob');
    expect([...loadRead(store, 'alice')]).toEqual(['a']);
    expect([...loadRead(store, 'bob')]).toEqual(['b']);
    expect(loadRead(store, 'carol').size).toBe(0);
    expect(loadRead(store).size).toBe(0);
  });

  it('starts empty when the stored text is not a list of ids', () => {
    const store = fake();
    store.data[readKey(null)] = 'not json';
    expect(loadRead(store).size).toBe(0);
    store.data[readKey(null)] = '{"a":1}';
    expect(loadRead(store).size).toBe(0);
    store.data[readKey(null)] = '[1,"a",null]';
    expect([...loadRead(store)]).toEqual(['a']);
  });

  it('works when the browser refuses storage', () => {
    const refusing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(loadRead(refusing).size).toBe(0);
    expect(() => saveRead(new Set(['a']), refusing)).not.toThrow();
    expect(loadRead(null).size).toBe(0);
    expect(() => saveRead(new Set(['a']), null)).not.toThrow();
  });

  it('keeps only the newest 500 marks', () => {
    const store = fake();
    saveRead(new Set(Array.from({ length: 520 }, (_, n) => 'id' + n)), store);
    const kept = [...loadRead(store)];
    expect(kept).toHaveLength(500);
    expect(kept[0]).toBe('id20');
    expect(kept.at(-1)).toBe('id519');
  });

  it('counts only the notices that are not read', () => {
    const notices = [{ id: 'a' }, { id: 'b' }, { id: 'c' }] as Notice[];
    expect(unreadCount(notices, new Set(['b', 'gone']))).toBe(2);
  });

  it('forgets the mark of a condition that has ended, so that the next one is new', () => {
    const now = [{ id: 'now:laya:timeout' }] as Notice[];
    const read = new Set(['now:backend-offline', 'now:laya:timeout', 'critical:a@dec-a']);
    expect([...dropEnded(read, now)]).toEqual(['now:laya:timeout', 'critical:a@dec-a']);
    expect(dropEnded(read, [{ id: 'now:backend-offline' }, { id: 'now:laya:timeout' }] as Notice[])).toBe(read);
  });

  it('keeps the marks that the caller cannot judge yet, such as feeds that have not arrived', () => {
    const read = new Set(['now:feed:weather', 'now:laya:timeout']);
    expect([...dropEnded(read, [], (id) => id.startsWith('now:feed:'))]).toEqual(['now:feed:weather']);
  });
});

describe('announcement', () => {
  const critical = (id: string) => ({ id, kind: 'critical', title: `Fire, North · ${id}`, body: '' }) as Notice;
  const dispatch = { id: 'd', kind: 'dispatch', title: 'x', body: '' } as Notice;

  it('treats the first list as what is already known and says nothing', () => {
    expect(announcement(null, [critical('a'), critical('b')], new Set())).toEqual({ text: '', urgent: new Set(['a', 'b']) });
  });

  it('names one new critical or review item and counts several', () => {
    const known = new Set(['a']);
    expect(announcement(known, [critical('a'), critical('b')], new Set()).text).toBe('Critical priority: Fire, North · b.');
    expect(announcement(known, [critical('a'), critical('b'), critical('c')], new Set()).text).toBe('2 new items need attention.');
  });

  it('does not announce what was read, a dispatch, or what is already known', () => {
    expect(announcement(new Set(), [critical('a')], new Set(['a'])).text).toBe('');
    expect(announcement(new Set(), [dispatch], new Set()).text).toBe('');
    expect(announcement(new Set(['a']), [critical('a')], new Set()).text).toBe('');
  });

  it('lets an item that went away and came back be announced again', () => {
    const gone = announcement(new Set(['a']), [], new Set());
    expect(gone.urgent.size).toBe(0);
    expect(announcement(gone.urgent, [critical('a')], new Set()).text).toBe('Critical priority: Fire, North · a.');
  });
});
