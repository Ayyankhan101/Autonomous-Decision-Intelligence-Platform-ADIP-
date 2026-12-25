import { createContext, useContext } from 'react';
import type { Access, Permission } from '../types/history';

export interface AccessState {
  access: Access;
  signOut: () => Promise<void>;
}

/** Null until the backend has said who is signed in. Pages are not shown before that. */
export const AccessContext = createContext<AccessState | null>(null);

/**
 * Whether to offer an action. This only keeps useless buttons away: the backend checks the role on
 * every request, and it refuses the request when the role does not allow it.
 */
export function useCan(permission: Permission): boolean {
  const state = useContext(AccessContext);
  return !!state && (!state.access.login_required || state.access.permissions.includes(permission));
}
