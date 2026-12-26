import { useEffect, useId, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { useLoad, type Load } from '../../hooks/useLoad';
import {
  LIMIT,
  MIN_REMOTE,
  buildGroups,
  flatten,
  groupHeading,
  isSearchShortcut,
  noMatch,
  stepActive,
  type Destination,
  type Remote,
  type Result,
} from '../../lib/search';
import type { Case } from '../../lib/cases';
import { historyApi } from '../../services/history';
import type { Resource } from '../../types/api';
import { ModalDialog } from './ModalDialog';
import { focusMainIfLost, isMac, isTextField } from './platform';
import { useDebounced } from './useDebounced';
import './shell.css';

interface SearchDialogProps {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  cases: readonly Case[];
  resources: readonly Resource[];
  onOpenDestination: (to: Destination) => void;
}

/** Ctrl+K or Cmd+K, anywhere in the app, also on a page that has no header. */
export function SearchDialog({ open, onOpen, onClose, cases, resources, onOpenDestination }: SearchDialogProps) {
  const latest = useRef({ open, onOpen });
  useEffect(() => {
    latest.current = { open, onOpen };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isSearchShortcut(event, { mac: isMac(), inField: isTextField(event.target) })) return;
      // A form that is open (with text typed into it) must not be covered by this dialog. A menu may be.
      // The resolve form is a `div` with role="dialog". The override and report forms are native dialogs.
      if (!latest.current.open && document.querySelector('dialog[open]:not(.sh-pop), [role="dialog"]:not(dialog)')) return;
      event.preventDefault();
      latest.current.onOpen();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <ModalDialog open={open} titleId="sh-search-title" onClose={onClose} className="sh-top">
      <SearchBody
        cases={cases}
        resources={resources}
        onClose={onClose}
        onPick={(result) => {
          onClose();
          onOpenDestination(result.to);
          focusMainIfLost();
        }}
      />
    </ModalDialog>
  );
}

interface SearchBodyProps {
  cases: readonly Case[];
  resources: readonly Resource[];
  onClose: () => void;
  onPick: (result: Result) => void;
}

function SearchBody({ cases, resources, onClose, onPick }: SearchBodyProps) {
  const base = useId();
  const [text, setText] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);
  const term = text.trim();
  // The backend is asked once the typing has paused. The chain check recalculates every hash, so it is not asked at every key.
  const settled = useDebounced(term, 400);
  const asked = settled.length >= MIN_REMOTE ? settled : null;
  const decisions = useLoad(asked, (signal) => historyApi.list({ q: settled }, { limit: LIMIT }, signal));
  const audit = useLoad(asked, (signal) => historyApi.chain({ q: settled, limit: LIMIT }, signal));

  const remote = <T, R>(load: Load<T>, rows: (data: T) => { rows: R[]; total: number }): Remote<R> => {
    if (term.length < MIN_REMOTE) return { state: 'idle' };
    if (term !== settled || (!load.data && !load.error)) return { state: 'loading' };
    if (load.error) return { state: 'error', message: load.error };
    return { state: 'done', ...rows(load.data as T) };
  };
  const groups = buildGroups({
    term,
    cases,
    resources,
    decisions: remote(decisions, (data) => data),
    audit: remote(audit, (data) => data),
  });
  const flat = flatten(groups);
  const current = flat.find((result) => result.id === activeId) ?? flat[0] ?? null;
  const index = new Map(flat.map((result, at) => [result.id, at]));
  const optionId = (result: Result) => `${base}-${index.get(result.id)}`;

  // Keeps the active result in view when the arrow keys move past the edge of the list.
  const activeDomId = current ? optionId(current) : null;
  useEffect(() => {
    if (activeDomId) document.getElementById(activeDomId)?.scrollIntoView({ block: 'nearest' });
  }, [activeDomId]);

  const unanswered = groups.filter((group) => group.status !== 'done');
  let status: string;
  if (!term) status = 'Type to search incidents, units, decisions and audit records.';
  else if (noMatch(groups, term)) status = `No match for “${term}”. Try another word or an id.`;
  else if (unanswered.some((group) => group.status === 'loading')) status = 'Searching decisions and audit records…';
  else if (term.length < MIN_REMOTE) status = 'Type one more character to search decisions and audit records.';
  else if (!flat.length) status = 'Nothing found in the parts that answered.';
  else status = `${flat.length} ${flat.length === 1 ? 'result' : 'results'}.`;

  return (
    <div className="sh-body">
      <h2 className="sh-sr" id="sh-search-title">
        Search
      </h2>
      <label className="sh-search-in">
        <Search size={17} aria-hidden />
        <input
          role="combobox"
          aria-label="Search pages, incidents, units, decisions and audit records"
          aria-expanded={flat.length > 0}
          aria-controls={`${base}-list`}
          aria-activedescendant={current ? optionId(current) : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          maxLength={200}
          placeholder="Search pages, incidents, units, decisions and audit records"
          data-autofocus
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setActiveId(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setActiveId(stepActive(flat, current?.id ?? null, event.key === 'ArrowDown' ? 1 : -1));
            } else if (event.key === 'Enter' && current && !event.nativeEvent.isComposing) {
              event.preventDefault();
              onPick(current);
            }
          }}
        />
      </label>
      <button type="button" className="icon-btn sh-search-x" aria-label="Close search" onClick={onClose}>
        <X size={18} aria-hidden />
      </button>
      <p className="sh-status" role="status">
        {status}
      </p>
      <div role="listbox" id={`${base}-list`} aria-label="Search results" className="sh-results">
        {groups
          .filter((group) => group.results.length > 0)
          .map((group) => (
            <div role="group" key={group.id} aria-labelledby={`${base}-${group.id}`}>
              <div className="sh-group-h" id={`${base}-${group.id}`}>
                {groupHeading(group)}
              </div>
              {group.results.map((result) => (
                <div
                  role="option"
                  key={result.id}
                  id={optionId(result)}
                  className="sh-opt"
                  aria-selected={result.id === current?.id}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseMove={() => {
                    if (result.id !== current?.id) setActiveId(result.id);
                  }}
                  onClick={() => onPick(result)}
                >
                  <b>{result.title}</b>
                  <span>{result.detail}</span>
                </div>
              ))}
            </div>
          ))}
      </div>
      {groups
        .filter((group) => group.status === 'error')
        .map((group) => (
          <p className="err" role="alert" key={group.id}>
            {group.label}: {group.message}
          </p>
        ))}
    </div>
  );
}
