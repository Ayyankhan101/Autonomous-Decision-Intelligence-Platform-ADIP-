import { useCallback, useEffect, useRef, useState } from 'react';
import { PAUSED_ERROR, isPausedError } from '../lib/clock';

export interface Toast {
  text: string;
  type: 'success' | 'error';
}

/**
 * Shared "run an API action, show the outcome" behaviour for control panels.
 *
 * `run(action)` flips `busy`, awaits the action and shows whatever it returns as a
 * success toast (a plain string, or a `{ text, type }` for a non-success outcome).
 * A thrown error becomes an error toast. The toast clears itself after `durationMs`.
 */
export function useActionToast(durationMs = 4000) {
  const [message, setMessage] = useState<Toast | null>(null);
  const [busy, setBusy] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const show = useCallback(
    (text: string, type: Toast['type'] = 'success') => {
      if (timerRef.current) clearTimeout(timerRef.current);
      setMessage({ text, type });
      timerRef.current = setTimeout(() => setMessage(null), durationMs);
    },
    [durationMs],
  );

  const dismiss = useCallback(() => setMessage(null), []);

  const run = useCallback(
    async (action: () => Promise<string | Toast | void>) => {
      setBusy(true);
      try {
        const outcome = await action();
        if (typeof outcome === 'string') show(outcome);
        else if (outcome) show(outcome.text, outcome.type);
      } catch (err: unknown) {
        show(isPausedError(err) ? PAUSED_ERROR : err instanceof Error ? err.message : String(err), 'error');
      } finally {
        setBusy(false);
      }
    },
    [show],
  );

  return { message, busy, show, dismiss, run };
}
