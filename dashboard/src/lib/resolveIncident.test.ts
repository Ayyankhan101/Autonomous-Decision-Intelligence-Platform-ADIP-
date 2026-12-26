import { describe, expect, it } from 'vitest';
import {
  canOverrideIncident,
  canResolveIncident,
  canSubmitResolve,
  dispatchView,
  formatResolveSuccess,
  pickFocusTarget,
  resolveErrorMessage,
  unitsAreCurrent,
} from './resolveIncident';

describe('canResolveIncident', () => {
  it('allows every lifecycle stage except resolved', () => {
    for (const lifecycle of [
      'detected',
      'validated',
      'prioritized',
      'resource_assigned',
      'active',
    ] as const) {
      expect(canResolveIncident({ lifecycle })).toBe(true);
    }
  });

  it('refuses an already resolved incident', () => {
    expect(canResolveIncident({ lifecycle: 'resolved' })).toBe(false);
  });

  it('refuses when there is no incident', () => {
    expect(canResolveIncident(null)).toBe(false);
    expect(canResolveIncident(undefined)).toBe(false);
  });
});

describe('canSubmitResolve', () => {
  it('needs a non-blank operator id and reason', () => {
    expect(canSubmitResolve('op-1', 'Scene cleared', false)).toBe(true);
    expect(canSubmitResolve('', 'Scene cleared', false)).toBe(false);
    expect(canSubmitResolve('op-1', '', false)).toBe(false);
    expect(canSubmitResolve('   ', 'Scene cleared', false)).toBe(false);
    expect(canSubmitResolve('op-1', ' \n\t ', false)).toBe(false);
  });

  it('blocks a second submit while a request is in flight', () => {
    expect(canSubmitResolve('op-1', 'Scene cleared', true)).toBe(false);
  });
});

describe('resolveErrorMessage', () => {
  it('tells a stale decision from a closed case', () => {
    const stale = '[409] incident INC-1 no longer stands at decision dec-1; reload and close the current case';
    expect(resolveErrorMessage(new Error(stale))).toContain('newer decision');
  });

  it('maps 409 to an already-resolved message', () => {
    expect(resolveErrorMessage(new Error('[409] incident INC-1 is already resolved'))).toBe(
      'Incident is already resolved.',
    );
  });

  it('maps 503 to an audit-write-failed message that says nothing changed', () => {
    expect(resolveErrorMessage(new Error('[503] server error: audit write failed'))).toBe(
      'Audit write failed, nothing changed.',
    );
  });

  it('maps 422 without leaking a raw validation payload', () => {
    expect(resolveErrorMessage(new Error('[422] [object Object]'))).toBe(
      'Operator ID (max 120 characters) and reason (max 1000 characters) are both required.',
    );
  });

  it('keeps the server message for other statuses', () => {
    expect(resolveErrorMessage(new Error('[404] not found: unknown incident INC-9'))).toBe(
      '[404] not found: unknown incident INC-9',
    );
    expect(resolveErrorMessage(new Error('[500] server error: boom'))).toBe(
      '[500] server error: boom',
    );
  });

  it('keeps messages that carry no status prefix', () => {
    expect(resolveErrorMessage(new Error('rate limited, retrying in 5s'))).toBe(
      'rate limited, retrying in 5s',
    );
    expect(resolveErrorMessage(new TypeError('Failed to fetch'))).toBe('Failed to fetch');
  });

  it('stringifies non-Error values', () => {
    expect(resolveErrorMessage('plain failure')).toBe('plain failure');
  });
});

describe('formatResolveSuccess', () => {
  it('names the released units', () => {
    expect(
      formatResolveSuccess({
        incident_id: 'INC-1',
        lifecycle: 'resolved',
        released_resource_ids: ['AMB-01', 'FIRE-02'],
      }),
    ).toBe('Incident INC-1 resolved. Released units: AMB-01, FIRE-02.');
  });

  it('says so when no units were assigned', () => {
    expect(formatResolveSuccess({ incident_id: 'INC-2', lifecycle: 'resolved', released_resource_ids: [] })).toBe(
      'Incident INC-2 resolved. No units were assigned.',
    );
  });
});

describe('unitsAreCurrent', () => {
  it('is false only for an incident known to be resolved', () => {
    expect(unitsAreCurrent({ lifecycle: 'resolved' })).toBe(false);
    for (const lifecycle of ['detected', 'resource_assigned', 'active'] as const) {
      expect(unitsAreCurrent({ lifecycle })).toBe(true);
    }
  });

  it('makes no release claim when the incident is unknown', () => {
    expect(unitsAreCurrent(null)).toBe(true);
    expect(unitsAreCurrent(undefined)).toBe(true);
  });
});

describe('canOverrideIncident', () => {
  it('closes overrides once an incident is resolved', () => {
    expect(canOverrideIncident({ lifecycle: 'resolved' })).toBe(false);
    expect(canOverrideIncident({ lifecycle: 'active' })).toBe(true);
    expect(canOverrideIncident({ lifecycle: 'detected' })).toBe(true);
  });

  it('offers nothing without an incident', () => {
    expect(canOverrideIncident(null)).toBe(false);
    expect(canOverrideIncident(undefined)).toBe(false);
  });
});

describe('dispatchView', () => {
  it('keeps the live wording while the incident is open', () => {
    expect(dispatchView({ lifecycle: 'active' }, ['fire-01'])).toEqual({
      current: true,
      ids: ['fire-01'],
      heading: 'Resource Dispatch Assignments',
      countLabel: 'Assigned: 1',
      emptyText: null,
    });
  });

  it('shows a resolved incident units as released, not as currently assigned', () => {
    const view = dispatchView({ lifecycle: 'resolved' }, ['fire-01', 'amb-02']);
    expect(view.current).toBe(false);
    expect(view.ids).toEqual(['fire-01', 'amb-02']);
    expect(view.heading).toBe('Units released on resolve');
    expect(view.countLabel).toBe('Assigned at decision time: 2');
    expect(view.countLabel).not.toMatch(/^Assigned:/);
  });

  it('says so when a resolved incident had no units', () => {
    expect(dispatchView({ lifecycle: 'resolved' }, []).emptyText).toBe(
      'No units were assigned at decision time.',
    );
  });

  it('treats an unknown incident like an open one', () => {
    expect(dispatchView(null, ['amb-01']).current).toBe(true);
  });
});

describe('pickFocusTarget', () => {
  const node = (name: string, isConnected = true) => ({ name, isConnected });
  const opener = node('opener');
  const heading = node('heading');
  const main = node('main');

  it('returns focus to the opener after cancel while it is still on the page', () => {
    expect(pickFocusTarget(false, opener, [heading, main])).toBe(opener);
  });

  it('skips the opener after a successful resolve: it is about to be replaced', () => {
    expect(pickFocusTarget(true, opener, [heading, main])).toBe(heading);
  });

  it('falls back when the opener is already gone', () => {
    expect(pickFocusTarget(false, node('opener', false), [heading, main])).toBe(heading);
    expect(pickFocusTarget(false, null, [heading, main])).toBe(heading);
  });

  it('walks past fallbacks that are missing or detached', () => {
    expect(pickFocusTarget(true, opener, [null, node('heading', false), main])).toBe(main);
  });

  it('returns null when nothing can take focus', () => {
    expect(pickFocusTarget(true, opener, [null, undefined])).toBeNull();
    expect(pickFocusTarget(false, null, [])).toBeNull();
  });
});
