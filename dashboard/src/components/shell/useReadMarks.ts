import { useCallback, useEffect, useRef, useState } from 'react';
import { dropEnded, loadRead, readKey, saveRead, type Notice } from '../../lib/notifications';

/**
 * Which notices were read. The marks live in `localStorage`, and a change in another tab arrives here too.
 * `known` is false until the app knows its own state: the empty list before that must not end any condition.
 * The same holds for the feeds, which arrive after the state. The marks belong to `user` (null: sign-in is off).
 */
export function useReadMarks(notices: readonly Notice[], known: boolean, feedsKnown: boolean, user: string | null) {
  const [stored, setStored] = useState<ReadonlySet<string>>(() => loadRead(undefined, user));
  // Derived while rendering: the mark of an outage that has ended must not hide the next one.
  const read = known ? dropEnded(stored, notices, feedsKnown ? undefined : (id) => id.startsWith('now:feed:')) : stored;
  if (read !== stored) setStored(read);

  const latest = useRef(read);
  useEffect(() => {
    latest.current = read;
    saveRead(read, undefined, user);
  }, [read, user]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === readKey(user) || event.key === null) setStored(loadRead(undefined, user));
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [user]);

  // Saved here, not only in the effect: a click can also move this component away (the Presenter's tools move from the
  // sidebar to the header), and then the effect would never run.
  const mark = useCallback(
    (ids: readonly string[]) => {
      if (ids.every((id) => latest.current.has(id))) return;
      const next = new Set([...latest.current, ...ids]);
      latest.current = next;
      saveRead(next, undefined, user);
      setStored(next);
    },
    [user],
  );
  return { read, mark };
}
