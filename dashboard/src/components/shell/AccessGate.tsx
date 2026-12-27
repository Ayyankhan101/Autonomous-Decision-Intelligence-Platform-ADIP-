import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessContext, type AccessState } from '../../hooks/useAccess';
import { clearRead } from '../../lib/notifications';
import { gateChange, gateProblem, mayRecheck } from '../../lib/roles';
import { askWhileWaking } from '../../lib/waking';
import { SIGN_IN_EVENT } from '../../services/api';
import { accessApi } from '../../services/history';
import type { Access } from '../../types/history';
import { SignIn } from './SignIn';
import './shell.css';

type Gate =
  | { kind: 'loading'; waking: boolean }
  | { kind: 'failed'; message: string; token: boolean }
  | { kind: 'ready'; access: Access; notice: string | null };

const signedOut = (access: Access): Access => ({ ...access, user: null, permissions: [] });

/**
 * Nothing of the app is shown before the backend has said who is signed in. When that cannot be found
 * out, the app stays closed: it never lets people in as if everything were allowed.
 */
export function AccessGate({ children }: { children: ReactNode }) {
  const [attempt, setAttempt] = useState(0);
  const [gate, setGate] = useState<Gate>({ kind: 'loading', waking: false });
  const latest = useRef(gate);
  useEffect(() => {
    latest.current = gate;
  });
  // Who was signed in here last. Module state of the pages (a record that was open, the 3D camera) must not pass to another person.
  const lastUser = useRef<string | null>(null);
  const asking = useRef<AbortController | null>(null);
  const askedAt = useRef(0);

  /** Shows the app, or the sign-in page, for what the backend said. Another person starts from a clean page. */
  const accept = useCallback((access: Access, notice: string | null = null) => {
    const name = access.user?.username ?? null;
    if (name && lastUser.current && lastUser.current !== name) {
      window.location.assign('/dashboard');
      return;
    }
    if (name) lastUser.current = name;
    setGate({ kind: 'ready', access, notice });
  }, []);

  useEffect(() => {
    const stop = new AbortController();
    const onWaking = () => setGate({ kind: 'loading', waking: true });
    askWhileWaking(() => accessApi.me(stop.signal), stop.signal, onWaking).then(
      (access) => {
        if (!stop.signal.aborted) accept(access);
      },
      (failure: unknown) => {
        if (stop.signal.aborted) return;
        const { kind, text } = gateProblem(failure);
        setGate({ kind: 'failed', message: text, token: kind === 'token' });
      },
    );
    return () => stop.abort();
  }, [attempt, accept]);

  /**
   * Asks again who is signed in. The session cookie is shared by every tab, and the server can be restarted in another mode, so a
   * screen that has been waiting can be about somebody else. A request that cannot reach the server changes nothing: a short outage
   * must not throw away what a person has typed.
   */
  const recheck = useCallback(
    (source: Parameters<typeof mayRecheck>[0]) => {
      const now = Date.now();
      if (latest.current.kind !== 'ready' || !mayRecheck(source, { busy: asking.current !== null, now, last: askedAt.current })) return;
      askedAt.current = now;
      const stop = new AbortController();
      asking.current = stop;
      accessApi
        .me(stop.signal)
        .then((fresh) => {
          const current = latest.current;
          if (stop.signal.aborted || current.kind !== 'ready') return;
          const change = gateChange(current.access, fresh);
          if (change === 'signed_out') setGate({ kind: 'ready', access: signedOut(fresh), notice: 'Your session has ended. Sign in again.' });
          if (change === 'changed') accept(fresh);
        })
        .catch(() => {})
        .finally(() => {
          if (asking.current === stop) asking.current = null;
        });
    },
    [accept],
  );

  useEffect(() => {
    // A request that the backend refuses as "nobody is signed in" ends the session at once, and the answer to the
    // question tells whether somebody else is signed in now. `/api/auth/me` itself does not fire this event.
    const onSignedOut = () => {
      setGate((now) =>
        now.kind === 'ready' && now.access.login_required && now.access.user
          ? { kind: 'ready', access: signedOut(now.access), notice: 'Your session has ended. Sign in again.' }
          : now,
      );
      recheck('signed_out');
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') recheck('visible');
    };
    const onFocus = () => recheck('focus');
    const onShow = () => recheck('pageshow');
    window.addEventListener(SIGN_IN_EVENT, onSignedOut);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', onShow);
    return () => {
      window.removeEventListener(SIGN_IN_EVENT, onSignedOut);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', onShow);
      asking.current?.abort();
    };
  }, [recheck]);

  const signOut = useCallback(async () => {
    const now = latest.current;
    const username = now.kind === 'ready' ? (now.access.user?.username ?? null) : null;
    const access = await accessApi.logout();
    // The browser can be shared: what this person has read must not stay in it.
    if (username) clearRead(undefined, username);
    setGate({ kind: 'ready', access: signedOut(access), notice: 'You are signed out.' });
  }, []);

  const state = useMemo<AccessState | null>(() => (gate.kind === 'ready' ? { access: gate.access, signOut } : null), [gate, signOut]);

  if (gate.kind === 'loading') {
    return (
      <div className="px sh-signin" role="status">
        <p className="soft">{gate.waking ? 'Starting the server. This can take up to 2 minutes…' : 'Checking who is signed in…'}</p>
      </div>
    );
  }
  if (gate.kind === 'failed') {
    return (
      <main className="px sh-signin" id="app-main">
        <div className="sh-card">
          <h1>{gate.token ? 'This server does not accept a sign-in from a browser' : 'JevCity cannot check who is signed in'}</h1>
          <p className="err" role="alert">
            {gate.message}
          </p>
          {gate.token ? (
            <p className="soft">There is no form to fill in, because no name or password would work.</p>
          ) : (
            <>
              <p className="soft">The app opens only after the backend has said who is signed in.</p>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  setGate({ kind: 'loading', waking: false });
                  setAttempt((count) => count + 1);
                }}
              >
                Try again
              </button>
            </>
          )}
        </div>
      </main>
    );
  }
  const { access, notice } = gate;
  if (access.login_required && !access.user) {
    return <SignIn notice={notice} onSignedIn={(next) => accept(next)} />;
  }
  // Children are keyed by user: another person starts from nothing.
  return (
    <AccessContext.Provider value={state}>
      <Fragment key={access.user?.username ?? 'open'}>{children}</Fragment>
    </AccessContext.Provider>
  );
}
