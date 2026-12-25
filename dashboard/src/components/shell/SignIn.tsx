import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Activity, CircleAlert, Eye, EyeOff } from 'lucide-react';
import { signInProblem, type SignInProblem } from '../../lib/roles';
import { duration } from '../../lib/time';
import { accessApi } from '../../services/history';
import type { Access } from '../../types/history';
import { ThemeButton } from '../ThemeButton';
import './shell.css';

interface SignInProps {
  /** Why the page is shown, when it is not the first visit: a session that ended, or a sign-out. */
  notice: string | null;
  onSignedIn: (access: Access) => void;
}

/**
 * The page before the app. The password lives in this form's state until the answer comes, and nowhere else:
 * it is never written to storage, and it is cleared after a failed try.
 */
export function SignIn({ notice, onSignedIn }: SignInProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  // A new object for every failed try, so that the focus goes to the message also when the text is the same.
  const [failed, setFailed] = useState<{ problem: SignInProblem } | null>(null);
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const message = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (failed) message.current?.focus();
  }, [failed]);
  useEffect(() => {
    if (!until) return;
    const timer = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= until) clearInterval(timer);
    }, 500);
    return () => clearInterval(timer);
  }, [until]);

  const waiting = Math.max(0, Math.ceil((until - now) / 1000));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || waiting > 0) return;
    setBusy(true);
    try {
      const access = await accessApi.login(username.trim(), password);
      if (access.login_required && !access.user) throw new Error('The backend answered without an account.');
      onSignedIn(access);
    } catch (failure) {
      const problem = signInProblem(failure);
      setFailed({ problem });
      setPassword('');
      setBusy(false);
      if (problem.waitS) {
        const time = Date.now();
        setNow(time);
        setUntil(time + problem.waitS * 1000);
      }
    }
  };

  return (
    <main className="px sh-signin" id="app-main">
      <ThemeButton />
      <form className="sh-card" aria-labelledby="sh-signin-title" onSubmit={(event) => void submit(event)}>
        <div className="sh-brand">
          <span className="sh-mark" aria-hidden>
            <Activity size={20} />
          </span>
          <div>
            <b>JevCity</b>
            <small>Decision platform (ADIP)</small>
          </div>
        </div>
        <h1 id="sh-signin-title">Sign in</h1>
        <p className="soft">This is a simulation. Ask the person who runs this server for an account.</p>
        {notice && (
          <p className="sh-notice" role="status">
            {notice}
          </p>
        )}
        <label className="field">
          <span>User name</span>
          <input
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            maxLength={64}
            autoFocus
            value={username}
            onChange={(event) => {
              setUsername(event.target.value);
              // The wait that the server named belongs to the name that was tried. The server answers again for another one.
              setUntil(0);
            }}
          />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            name="password"
            type={shown ? 'text' : 'password'}
            autoComplete="current-password"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            maxLength={256}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <button type="button" className="link" onClick={() => setShown(!shown)}>
          {shown ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
          {shown ? 'Hide password' : 'Show password'}
        </button>
        {failed && (
          <p className="sh-error" role="alert" tabIndex={-1} ref={message}>
            <CircleAlert size={16} aria-hidden />
            <span>{failed.problem.text}</span>
          </p>
        )}
        <button type="submit" className="btn primary" disabled={busy || waiting > 0}>
          {busy ? 'Signing in…' : waiting > 0 ? `Try again in ${duration(waiting)}` : 'Sign in'}
        </button>
      </form>
    </main>
  );
}
