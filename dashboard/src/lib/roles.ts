import { ThrottledError } from '../services/api';
import type { Access, Permission, Role } from '../types/history';
import { loadError } from './loadError';
import { duration } from './time';

/** The order of the columns in every table of roles and abilities. */
export const PERMISSIONS: readonly Permission[] = ['report', 'decide', 'resolve', 'policy', 'simulate', 'verify'];

/** The words of the contract (`jevcity/schemas/access.py`). `does` follows "may" or "cannot". */
export const PERMISSION_TEXT: Record<Permission, { column: string; does: string }> = {
  report: { column: 'Report', does: 'report an incident and add an image to one' },
  decide: { column: 'Decide', does: 'sign a decision: approve, change, reject, or ask for another check' },
  resolve: { column: 'Close', does: 'close an incident' },
  policy: { column: 'Policy', does: 'change the policy position' },
  simulate: { column: 'Simulate', does: 'control the simulation, the AI modes and the feeds' },
  verify: { column: 'Verify', does: 'run the checks of the audit chain' },
};

type RoleList = Access['roles'];

export const roleName = (roles: RoleList, role: Role): string =>
  roles.find((item) => item.role === role)?.name ?? role[0].toUpperCase() + role.slice(1);

export function abilities(permissions: readonly Permission[]): { may: string[]; mayNot: string[] } {
  const has = new Set(permissions);
  return {
    may: PERMISSIONS.filter((permission) => has.has(permission)).map((permission) => PERMISSION_TEXT[permission].does),
    mayNot: PERMISSIONS.filter((permission) => !has.has(permission)).map((permission) => PERMISSION_TEXT[permission].does),
  };
}

export const rolesWith = (roles: RoleList, permission: Permission): string[] =>
  roles.filter((role) => role.permissions.includes(permission)).map((role) => role.name);

/** Why a control is switched off. The server refuses the request as well. */
export function denyReason(roles: RoleList, permission: Permission): string {
  const base = `Your role cannot ${PERMISSION_TEXT[permission].does}.`;
  const who = rolesWith(roles, permission);
  return who.length ? `${base} Roles that can: ${who.join(', ')}.` : base;
}

export function permissionRows(roles: RoleList) {
  return roles.map((role) => ({
    role: role.role,
    name: role.name,
    cells: PERMISSIONS.map((permission) => ({ permission, allowed: role.permissions.includes(permission) })),
  }));
}

export interface SignInProblem {
  kind: 'wrong' | 'wait' | 'offline' | 'refused' | 'server' | 'off' | 'other';
  text: string;
  /** Seconds until another try is allowed. */
  waitS: number | null;
}

/**
 * What to tell a person whose sign-in did not work. The text never repeats what the server said:
 * it must not tell which part, the name or the password, was wrong.
 */
export function signInProblem(failure: unknown): SignInProblem {
  const problem = (kind: SignInProblem['kind'], text: string, waitS: number | null = null): SignInProblem => ({ kind, text, waitS });
  if (failure instanceof ThrottledError) {
    const waitS = Math.ceil(failure.retryAfterMs / 1000);
    return problem('wait', `Too many tries. Wait ${duration(waitS)}, then try again.`, waitS);
  }
  if (failure instanceof DOMException && failure.name === 'TimeoutError') {
    return problem('offline', 'The backend did not answer in time. Try again.');
  }
  if (failure instanceof TypeError) {
    return problem('offline', 'The backend cannot be reached. Check that it is running, then try again.');
  }
  const status = /^\[(\d{3})\]/.exec(failure instanceof Error ? failure.message : String(failure))?.[1];
  if (status === '401') return problem('wrong', 'The name or password is not right. Check both and try again.');
  if (status === '403' || status === '422') {
    return problem('refused', 'The backend did not accept this sign-in. Check the name and the password, then try again.');
  }
  // A server with sign-in off has no login route. Only that gives a 404 here.
  if (status === '404') return problem('off', 'This server does not offer sign-in now. Reload the page.');
  if (status === '503') return problem('server', 'Sign-in is busy. Try again in a moment.');
  if (status?.startsWith('5')) return problem('server', 'The backend reported an error. Try again in a moment.');
  return problem('other', 'Sign-in did not work. Try again.');
}

/**
 * Why the app cannot be opened before anybody is known. With sign-in on, `/api/auth/me` answers everybody.
 * A 401 there means sign-in is off and the server asks for an access token, which only programs send,
 * so a sign-in form could never work.
 */
export function gateProblem(failure: unknown): { kind: 'token' | 'failed'; text: string } {
  if (failure instanceof Error && /^\[401\]/.test(failure.message)) {
    return { kind: 'token', text: 'This server accepts only programs that send an access token. A person cannot sign in here.' };
  }
  return { kind: 'failed', text: loadError(failure) };
}

const showsSignIn = (access: Access) => access.login_required && !access.user;

/**
 * What a new answer of `/api/auth/me` means for the screen. The session cookie is shared by every tab and
 * the server can be restarted in another mode, so the screen can be about somebody else than the browser is.
 * `signed_out`: nobody is signed in now. `changed`: another person, role, permission set or mode.
 */
export function gateChange(current: Access, fresh: Access): 'same' | 'signed_out' | 'changed' {
  if (showsSignIn(fresh)) return showsSignIn(current) ? 'same' : 'signed_out';
  const permissions = (access: Access) => [...access.permissions].sort().join();
  const same =
    current.login_required === fresh.login_required &&
    current.user?.username === fresh.user?.username &&
    current.user?.role === fresh.user?.role &&
    permissions(current) === permissions(fresh);
  return same ? 'same' : 'changed';
}

/** A tab that comes back to the front fires several events at once. They share one request. */
export const RECHECK_GAP_MS = 5000;

export function mayRecheck(
  source: 'visible' | 'focus' | 'pageshow' | 'signed_out',
  { busy, now, last }: { busy: boolean; now: number; last: number },
): boolean {
  if (busy) return false;
  return source === 'signed_out' || now - last >= RECHECK_GAP_MS;
}
