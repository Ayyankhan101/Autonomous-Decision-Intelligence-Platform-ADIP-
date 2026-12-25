import { useContext, useState } from 'react';
import { LogOut, UserRound, X } from 'lucide-react';
import { AccessContext } from '../../hooks/useAccess';
import { loadError } from '../../lib/loadError';
import { abilities, roleName } from '../../lib/roles';
import { ModalDialog } from './ModalDialog';
import './shell.css';

/** Who is signed in and what that role may do. In an open demo it says that nobody is, and never invents a user. */
export function AccountMenu() {
  const context = useContext(AccessContext);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const access = context?.access ?? null;
  const user = access?.login_required ? access.user : null;
  const role = access && user ? roleName(access.roles, user.role) : null;
  const { may, mayNot } = abilities(access?.permissions ?? []);

  const signOut = async () => {
    if (!context) return;
    setBusy(true);
    setProblem(null);
    try {
      await context.signOut();
    } catch (failure) {
      setProblem(`Signing out was not confirmed. ${loadError(failure)}`);
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="sh-tool sh-wide"
        aria-haspopup="dialog"
        aria-label={user ? `Account: ${user.name}, ${role}` : 'Account: open demo, no sign-in'}
        onClick={() => {
          setProblem(null);
          setOpen(true);
        }}
      >
        <UserRound size={16} aria-hidden />
        <span className="sh-text">{user ? user.name : 'Open demo'}</span>
      </button>
      <ModalDialog open={open} titleId="sh-account-title" onClose={() => setOpen(false)} className="sh-pop">
        <div className="sh-body">
          <header className="sh-head">
            <h2 id="sh-account-title">{user ? user.name : 'Open demo, no sign-in'}</h2>
            <button type="button" className="icon-btn" aria-label="Close account" onClick={() => setOpen(false)}>
              <X size={18} aria-hidden />
            </button>
          </header>
          {user && access ? (
            <>
              <dl className="sh-facts">
                <div>
                  <dt>Signed in as</dt>
                  <dd>{user.username}</dd>
                </div>
                <div>
                  <dt>Role</dt>
                  <dd>{role}</dd>
                </div>
              </dl>
              <h3>This role may</h3>
              {may.length ? (
                <ul className="sh-list">
                  {may.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : (
                <p className="soft">This role has no permission to act.</p>
              )}
              {mayNot.length > 0 && (
                <>
                  <h3>This role may not</h3>
                  <ul className="sh-list">
                    {mayNot.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </>
              )}
              <p className="soft">The server checks the role on every request.</p>
              {problem && (
                <p className="err" role="alert">
                  {problem}
                </p>
              )}
              <button type="button" className="btn" disabled={busy} onClick={() => void signOut()}>
                <LogOut size={15} aria-hidden /> {busy ? 'Signing out…' : 'Sign out'}
              </button>
            </>
          ) : (
            <>
              <p>Nobody is signed in on this server, so every action is allowed.</p>
              <p className="soft">Roles apply only when the server turns sign-in on. Settings lists them.</p>
            </>
          )}
        </div>
      </ModalDialog>
    </>
  );
}
