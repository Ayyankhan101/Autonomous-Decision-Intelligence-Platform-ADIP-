import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { AccessContext } from '../../hooks/useAccess';
import {
  KIND_LABEL,
  announcement,
  deriveNotifications,
  unreadCount,
  type Notice,
  type NoticeInput,
} from '../../lib/notifications';
import type { Destination } from '../../lib/search';
import { ago } from '../../lib/time';
import { Empty } from '../parts';
import { ModalDialog } from './ModalDialog';
import { focusMainIfLost } from './platform';
import { useReadMarks } from './useReadMarks';
import './shell.css';

interface NotificationsProps extends NoticeInput {
  onOpenDestination: (to: Destination) => void;
}

/**
 * The bell. Every item is derived from the live state and the audit list that the app already loads, so it
 * is true when it appears and gone when it stops being true. Only the read marks are kept.
 */
export function Notifications({ onOpenDestination, ...input }: NotificationsProps) {
  const { cases, resources, auditEntries, state, feeds, isConnected } = input;
  const notices = useMemo(
    () => deriveNotifications({ cases, resources, auditEntries, state, feeds, isConnected }),
    [cases, resources, auditEntries, state, feeds, isConnected],
  );
  // Until the first answer there is nothing to compare with, so the empty list ends no condition.
  const known = state !== null || !isConnected;
  const access = useContext(AccessContext)?.access;
  // A lost connection is no news about the conditions behind it, so no mark is dropped until it is back.
  const { read, mark } = useReadMarks(notices, state !== null && isConnected, feeds !== null, access?.login_required ? (access.user?.username ?? null) : null);
  const unread = unreadCount(notices, read);
  const [open, setOpen] = useState(false);

  // The polite live region: only a new critical or review item, and not the ones that were there at the start.
  const [spoken, setSpoken] = useState('');
  const heard = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (!known) return;
    const next = announcement(heard.current, notices, read);
    heard.current = next.urgent;
    if (next.text) setSpoken(next.text);
  }, [known, notices, read]);

  const go = (notice: Notice) => {
    mark([notice.id]);
    setOpen(false);
    onOpenDestination(notice.to);
    focusMainIfLost();
  };

  return (
    <>
      <button
        type="button"
        className="sh-tool"
        aria-haspopup="dialog"
        aria-label={`Notifications, ${unread ? `${unread} unread` : 'none unread'}`}
        onClick={() => setOpen(true)}
      >
        <Bell size={17} aria-hidden />
        <span className="sh-text">Notifications</span>
        {unread > 0 && (
          <i className="sh-dot" aria-hidden>
            {unread > 9 ? '9+' : unread}
          </i>
        )}
      </button>
      <span className="sh-sr" role="status">
        {spoken}
      </span>
      <ModalDialog open={open} titleId="sh-notes-title" onClose={() => setOpen(false)} className="sh-pop">
        <div className="sh-body">
          <header className="sh-head">
            <h2 id="sh-notes-title">Notifications</h2>
            <div className="row tight">
              <button type="button" className="link" disabled={!unread} onClick={() => mark(notices.map((notice) => notice.id))}>
                Mark all read
              </button>
              <button type="button" className="icon-btn" aria-label="Close notifications" data-autofocus onClick={() => setOpen(false)}>
                <X size={18} aria-hidden />
              </button>
            </div>
          </header>
          {notices.length ? (
            <ul className="sh-notes-list">
              {notices.map((notice) => (
                <li key={notice.id}>
                  <button type="button" onClick={() => go(notice)}>
                    <span className="sh-kind">
                      {KIND_LABEL[notice.kind]}
                      {!read.has(notice.id) && <em className="sh-new">New</em>}
                    </span>
                    <b>{notice.title}</b>
                    {notice.body && <span>{notice.body}</span>}
                    {notice.at && (
                      <small>
                        <time dateTime={notice.at}>{ago(notice.at, state?.simulated_time)}</time>
                      </small>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          ) : !known ? (
            <Empty title="Not known yet">The first answer from the backend has not arrived.</Empty>
          ) : (
            <Empty title="Nothing needs attention">Critical cases, cases that wait for a person, dispatches, unit and system problems and signed decisions appear here.</Empty>
          )}
        </div>
      </ModalDialog>
    </>
  );
}
