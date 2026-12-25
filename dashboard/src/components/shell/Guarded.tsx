import { useContext, useId, type ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { AccessContext, useCan } from '../../hooks/useAccess';
import { denyReason } from '../../lib/roles';
import type { Permission } from '../../types/history';
import './shell.css';

interface GuardedProps {
  permission: Permission;
  /** Names the group of controls for a screen reader. */
  label: string;
  children: ReactNode;
}

/**
 * Controls that a role may not use stay in view, switched off, with the reason next to them. A disabled
 * fieldset switches off every control inside it, also those of components that know nothing about roles.
 * The backend refuses the request as well.
 */
export function Guarded({ permission, label, children }: GuardedProps) {
  const allowed = useCan(permission);
  const roles = useContext(AccessContext)?.access.roles ?? [];
  const reason = useId();
  return (
    <>
      {!allowed && (
        <p className="sh-reason" id={reason}>
          <Lock size={15} aria-hidden />
          <span>{denyReason(roles, permission)}</span>
        </p>
      )}
      <fieldset className="sh-guard" disabled={!allowed} aria-describedby={allowed ? undefined : reason}>
        <legend className="sh-sr">{label}</legend>
        {children}
      </fieldset>
    </>
  );
}
