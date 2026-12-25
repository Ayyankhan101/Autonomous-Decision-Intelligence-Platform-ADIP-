import { describe, expect, it } from 'vitest';
import { ThrottledError } from '../services/api';
import type { Access } from '../types/history';
import { PERMISSIONS, abilities, denyReason, gateChange, gateProblem, mayRecheck, permissionRows, roleName, rolesWith, signInProblem } from './roles';

const roles: Access['roles'] = [
  { role: 'admin', name: 'System administrator', permissions: ['report', 'decide', 'resolve', 'policy', 'simulate', 'verify'] },
  { role: 'manager', name: 'Operations manager', permissions: ['report', 'decide', 'resolve', 'policy', 'simulate', 'verify'] },
  { role: 'operator', name: 'Incident operator', permissions: ['report', 'resolve'] },
  { role: 'reviewer', name: 'Decision reviewer', permissions: ['decide', 'verify'] },
  { role: 'auditor', name: 'Auditor', permissions: ['verify'] },
];

describe('role names and abilities', () => {
  it('takes the name from the list of the server, else from the id', () => {
    expect(roleName(roles, 'manager')).toBe('Operations manager');
    expect(roleName([], 'manager')).toBe('Manager');
  });

  it('lists what a role may and may not do, in a fixed order', () => {
    const { may, mayNot } = abilities(['resolve', 'report']);
    expect(may).toEqual(['report an incident and add an image to one', 'close an incident']);
    expect(mayNot).toHaveLength(4);
    expect(mayNot[0]).toBe('sign a decision: approve, change, reject, or ask for another check');
    expect(abilities([...PERMISSIONS]).mayNot).toEqual([]);
    expect(abilities([]).may).toEqual([]);
  });

  it('finds the roles that hold a permission', () => {
    expect(rolesWith(roles, 'policy')).toEqual(['System administrator', 'Operations manager']);
    expect(rolesWith(roles, 'verify')).toHaveLength(4);
    expect(rolesWith([], 'policy')).toEqual([]);
  });

  it('gives a reason for a switched-off control', () => {
    expect(denyReason(roles, 'policy')).toBe(
      'Your role cannot change the policy position. Roles that can: System administrator, Operations manager.',
    );
    expect(denyReason([], 'simulate')).toBe('Your role cannot control the simulation, the AI modes and the feeds.');
  });

  it('builds one table row per role with one cell per permission', () => {
    const rows = permissionRows(roles);
    expect(rows.map((row) => row.name)).toEqual(roles.map((role) => role.name));
    expect(rows[2].cells.map((cell) => cell.permission)).toEqual([...PERMISSIONS]);
    expect(rows[2].cells.filter((cell) => cell.allowed).map((cell) => cell.permission)).toEqual(['report', 'resolve']);
    expect(permissionRows([])).toEqual([]);
  });
});

describe('why a sign-in did not work', () => {
  it('says the same thing for a wrong name and a wrong password, and never repeats the server', () => {
    const wrong = signInProblem(new Error('[401] unknown user alice'));
    expect(wrong.kind).toBe('wrong');
    expect(wrong.text).toBe('The name or password is not right. Check both and try again.');
    expect(wrong.text).not.toMatch(/alice|unknown/);
    expect(signInProblem(new Error('[401] bad password for alice')).text).toBe(wrong.text);
  });

  it('does not call a refused or invalid request a wrong password', () => {
    for (const status of ['403', '422']) {
      const problem = signInProblem(new Error(`[${status}] cross-site request refused`));
      expect(problem.kind).toBe('refused');
      expect(problem.text).not.toMatch(/not right|cross-site/);
    }
  });

  it('gives the wait when too many tries were made', () => {
    const problem = signInProblem(new ThrottledError(300_000));
    expect(problem).toMatchObject({ kind: 'wait', waitS: 300 });
    expect(problem.text).toBe('Too many tries. Wait 5 min, then try again.');
    expect(signInProblem(new ThrottledError(4200)).text).toBe('Too many tries. Wait 5 s, then try again.');
  });

  it('tells a missing backend from a slow one and from a failing one', () => {
    expect(signInProblem(new TypeError('Failed to fetch')).kind).toBe('offline');
    expect(signInProblem(new TypeError('Failed to fetch')).text).toContain('cannot be reached');
    expect(signInProblem(new DOMException('x', 'TimeoutError')).text).toContain('did not answer in time');
    const server = signInProblem(new Error('[500] server error: sqlite is locked'));
    expect(server.kind).toBe('server');
    expect(server.text).not.toContain('sqlite');
  });

  it('says that sign-in is busy, which the backend answers with 503, and does not blame the password', () => {
    const busy = signInProblem(new Error('[503] server error: sign-in is busy, try again in a moment'));
    expect(busy).toMatchObject({ kind: 'server', text: 'Sign-in is busy. Try again in a moment.' });
  });

  it('says that sign-in is not offered when the route is missing, which is how a server with sign-in off answers', () => {
    expect(signInProblem(new Error('[404] not found: Not Found'))).toMatchObject({
      kind: 'off',
      text: 'This server does not offer sign-in now. Reload the page.',
    });
  });

  it('keeps an unknown failure short and without detail', () => {
    expect(signInProblem('odd')).toMatchObject({ kind: 'other', waitS: null });
  });
});

describe('why the app cannot be opened', () => {
  it('tells a server that wants a token from one that cannot be reached', () => {
    const token = gateProblem(new Error('[401] missing or invalid bearer token'));
    expect(token.kind).toBe('token');
    expect(token.text).toBe('This server accepts only programs that send an access token. A person cannot sign in here.');
    expect(gateProblem(new TypeError('Failed to fetch'))).toEqual({ kind: 'failed', text: 'The backend cannot be reached.' });
    expect(gateProblem(new Error('[500] server error: boom'))).toEqual({ kind: 'failed', text: 'The backend reported an error: boom' });
  });
});

describe('asking again who is signed in', () => {
  const access = (more: Partial<Access> = {}): Access => ({
    login_required: true,
    user: { username: 'alice', name: 'Alice', role: 'manager' },
    permissions: ['report', 'decide'],
    roles,
    ...more,
  });
  const out = access({ user: null, permissions: [] });

  it('keeps the screen while the same person with the same role is signed in', () => {
    expect(gateChange(access(), access())).toBe('same');
    expect(gateChange(access(), access({ permissions: ['decide', 'report'] }))).toBe('same');
  });

  it('closes the app when nobody is signed in any more, also where sign-in was off before', () => {
    expect(gateChange(access(), out)).toBe('signed_out');
    expect(gateChange(access({ login_required: false, user: null }), out)).toBe('signed_out');
    expect(gateChange(out, out)).toBe('same');
  });

  it('replaces the app when another person, another role or another mode answers', () => {
    expect(gateChange(access(), access({ user: { username: 'bob', name: 'Bob', role: 'manager' } }))).toBe('changed');
    expect(gateChange(access(), access({ user: { username: 'alice', name: 'Alice', role: 'auditor' } }))).toBe('changed');
    expect(gateChange(access(), access({ permissions: ['report'] }))).toBe('changed');
    expect(gateChange(out, access())).toBe('changed');
    expect(gateChange(access(), access({ login_required: false, user: null }))).toBe('changed');
  });

  it('asks one request at a time, at once after a refusal, and not too often after a focus', () => {
    expect(mayRecheck('signed_out', { busy: true, now: 100_000, last: 0 })).toBe(false);
    expect(mayRecheck('signed_out', { busy: false, now: 100, last: 0 })).toBe(true);
    expect(mayRecheck('focus', { busy: false, now: 3000, last: 0 })).toBe(false);
    expect(mayRecheck('visible', { busy: false, now: 5000, last: 0 })).toBe(true);
    expect(mayRecheck('pageshow', { busy: true, now: 50_000, last: 0 })).toBe(false);
  });
});
