import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RELOAD_MS, useLoad, useThrottled } from '../../hooks/useLoad';
import { usePageParams } from '../../hooks/usePageParams';
import {
  COPY_NOTE,
  NO_LIST_FILTERS,
  ORIGIN_LABEL,
  PAGE_SIZE,
  CASE_STATE_LABEL,
  clampOffset,
  dateProblem,
  toHistoryFilters,
  type ListFilters,
} from '../../lib/history';
import { POLICY_RESULT_LABEL } from '../../lib/historyText';
import { historyApi } from '../../services/history';
import { INCIDENT_TYPE_LABEL } from '../ops/opsData';
import { LoadProblem, Tabs } from '../parts';
import { DecisionList } from './DecisionList';
import { CaseRecord, RecordPage } from './RecordPage';
import { ReportsPage } from './ReportsPage';
import './history.css';

/**
 * The filters, the page and the scroll place, kept for the whole browser session. App unmounts this page when the
 * reader goes to another page, and a visit to Trust & Audit and back should find the list where it was. The
 * address stays as it is.
 */
const kept = { filters: NO_LIST_FILTERS, offset: 0, top: 0 };

/** The box that scrolls this page: the nearest ancestor that is taller than the window, else the document. */
function scrollParent(node: HTMLElement | null): Element | null {
  for (let el = node?.parentElement ?? null; el; el = el.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) return el;
  }
  return document.scrollingElement;
}

type Options = [string, string][];
const TYPES: Options = [['', 'All types'], ...Object.entries(INCIDENT_TYPE_LABEL)];
const ZONES: Options = [['', 'All zones'], ...['north', 'south', 'east', 'west', 'central'].map((zone): [string, string] => [zone, zone.charAt(0).toUpperCase() + zone.slice(1)])];
const POLICIES: Options = [['', 'Any'], ...Object.entries(POLICY_RESULT_LABEL)];
const HUMAN: Options = [['', 'Any'], ['yes', 'Signed by a person'], ['no', 'Not signed']];
const STATES: Options = [['', 'Any'], ...Object.entries(CASE_STATE_LABEL)];
const SOURCES: Options = [['', 'Any'], ...Object.entries(ORIGIN_LABEL)];

const Pick = ({ label, value, options, onChange }: { label: string; value: string; options: Options; onChange: (value: string) => void }) => (
  <label className="field">
    <span>{label}</span>
    <select value={value} onChange={(event) => onChange(event.target.value)}>
      {options.map(([id, name]) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  </label>
);

/** One row of filters above everything that it scopes: both tabs read the same slice. */
export function FilterBar({ filters, onChange, onClear }: { filters: ListFilters; onChange: (patch: Partial<ListFilters>) => void; onClear: () => void }) {
  // Typing waits for a pause. A change of the text from outside, such as "Clear filters", shows in the box at once.
  const [draft, setDraft] = useState(filters.q);
  const [seen, setSeen] = useState(filters.q);
  if (filters.q !== seen) {
    setSeen(filters.q);
    setDraft(filters.q);
  }
  useEffect(() => {
    if (draft === filters.q) return;
    const timer = setTimeout(() => onChange({ q: draft }), 300);
    return () => clearTimeout(timer);
  }, [draft, filters.q, onChange]);
  // Text that was typed a moment ago must not come back after "Clear filters".
  const clear = () => {
    setDraft(NO_LIST_FILTERS.q);
    onClear();
  };
  const problem = dateProblem(filters);
  const changed = JSON.stringify(filters) !== JSON.stringify(NO_LIST_FILTERS);
  return (
    <section className="hx-filters" aria-label="Filters">
      <label className="field hx-search">
        <span>Search</span>
        <input
          type="search"
          value={draft}
          maxLength={200}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Decision, incident, unit, name or place"
        />
      </label>
      <label className="field">
        <span>Stored from (UTC date)</span>
        <input type="date" value={filters.from} aria-invalid={!!problem} onChange={(event) => onChange({ from: event.target.value })} />
      </label>
      <label className="field">
        <span>Stored to (UTC date)</span>
        <input type="date" value={filters.to} aria-invalid={!!problem} onChange={(event) => onChange({ to: event.target.value })} />
      </label>
      <Pick label="Type" value={filters.type} options={TYPES} onChange={(type) => onChange({ type: type as ListFilters['type'] })} />
      <Pick label="Zone" value={filters.zone} options={ZONES} onChange={(zone) => onChange({ zone: zone as ListFilters['zone'] })} />
      <Pick label="Policy result" value={filters.policy} options={POLICIES} onChange={(policy) => onChange({ policy: policy as ListFilters['policy'] })} />
      <Pick label="Human decision" value={filters.human} options={HUMAN} onChange={(human) => onChange({ human: human as ListFilters['human'] })} />
      <Pick label="Case state" value={filters.status} options={STATES} onChange={(status) => onChange({ status: status as ListFilters['status'] })} />
      <Pick label="Source" value={filters.origin} options={SOURCES} onChange={(origin) => onChange({ origin: origin as ListFilters['origin'] })} />
      <label className="check hx-run">
        <input type="checkbox" checked={filters.thisRun} onChange={(event) => onChange({ thisRun: event.target.checked })} />
        <span>
          This run only
          <small>An earlier run can reuse the same ids.</small>
        </span>
      </label>
      {changed && (
        <button type="button" className="link hx-clear" onClick={clear}>
          Clear filters
        </button>
      )}
      {problem && (
        <p className="err hx-problem" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

/**
 * Decision History: the decisions that were stored, and reports on them. The filters and the place in the list
 * live here, so opening a record and coming back, or switching between the two tabs, keeps them.
 */
export function HistoryPage({ version }: { version: number }) {
  const [params, setParams] = usePageParams();
  const tab = params.tab === 'reports' ? 'reports' : 'decisions';
  const { record, case: caseId } = params;
  const showing = !!(record || caseId);
  const [filters, setFilters] = useState<ListFilters>(() => kept.filters);
  const [offset, setOffset] = useState(() => kept.offset);
  useEffect(() => {
    kept.filters = filters;
    kept.offset = offset;
  }, [filters, offset]);
  const live = useThrottled(version, RELOAD_MS);
  const request = useMemo(() => toHistoryFilters(filters), [filters]);
  const problem = dateProblem(filters);
  const ready = !showing && !problem;

  // The key is null while the list is out of sight. Its last answer stays, so it comes back without a flash.
  const list = useLoad(ready && tab === 'decisions' ? JSON.stringify([request, offset]) : null, (signal) => historyApi.list(request, { limit: PAGE_SIZE, offset }, signal), live);
  const stats = useLoad(ready && tab === 'reports' ? JSON.stringify(request) : null, (signal) => historyApi.analytics(request, signal), live);

  // The list can become shorter under the reader. The page then moves back to the last one that still exists.
  const total = list.data?.total;
  if (total != null && clampOffset(total, offset) !== offset) setOffset(clampOffset(total, offset));

  const change = useCallback((patch: Partial<ListFilters>) => {
    setFilters((old) => ({ ...old, ...patch }));
    setOffset(0);
  }, []);

  const rows = list.data ?? list.last;
  const analytics = stats.data ?? stats.last;
  const hasRows = !!(tab === 'decisions' ? rows : analytics);

  // Opening a record hides the list, and the page gets shorter. The place is kept and put back, and keyboard focus
  // goes back to the link of the record that was open. The page does not own its scroll box, so one listener on the
  // window takes the scroll of whichever box holds this page. Nothing is stored before the first rows are shown,
  // because the page is short until then and the browser moves the scroll to the top.
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<Element | null>(null);
  const away = useRef(showing);
  const shown = useRef(false);
  const back = useRef<string | null>(null);
  useLayoutEffect(() => {
    away.current = showing;
    if (showing) {
      back.current = record ?? back.current;
      return;
    }
    if (!hasRows) return;
    box.current ??= scrollParent(root.current);
    if (box.current && kept.top) box.current.scrollTop = kept.top;
    shown.current = true;
    if (back.current && tab === 'decisions') {
      root.current?.querySelector<HTMLElement>(`a[data-uid="${CSS.escape(back.current)}"]`)?.focus({ preventScroll: true });
    }
    back.current = null;
  }, [showing, hasRows, record, tab]);
  useEffect(() => {
    const track = (event: Event) => {
      if (away.current || !shown.current || !root.current) return;
      const target = event.target instanceof Element ? event.target : document.scrollingElement;
      if (target?.contains(root.current)) {
        box.current = target;
        kept.top = target.scrollTop;
      }
    };
    window.addEventListener('scroll', track, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', track, { capture: true });
  }, []);

  const error = tab === 'decisions' ? list.error : stats.error;
  const retry = tab === 'decisions' ? list.retry : stats.retry;
  const busy = tab === 'decisions' ? list.loading : stats.loading;

  return (
    <div className="px hist" ref={root}>
      {record ? <RecordPage uid={record} version={live} /> : caseId ? <CaseRecord incidentId={caseId} version={live} /> : null}
      <div className="hx-main" hidden={showing}>
        <Tabs
          label="Decision History sections"
          items={[
            ['decisions', 'Decisions'],
            ['reports', 'Reports'],
          ]}
          value={tab}
          onChange={(next) => setParams({ tab: next === 'decisions' ? null : next, record: null, case: null })}
        />
        <FilterBar filters={filters} onChange={change} onClear={() => change(NO_LIST_FILTERS)} />
        {error && !problem && <LoadProblem error={error} retry={retry} />}
        {!problem && (
          <div className={busy ? 'hx-body dim' : 'hx-body'} aria-busy={busy}>
            {tab === 'decisions' && rows && <DecisionList data={rows} filters={filters} offset={offset} onOffset={setOffset} />}
            {tab === 'reports' && analytics && <ReportsPage data={analytics} filters={filters} />}
            {busy && !hasRows && (
              <p className="soft" role="status">
                Loading…
              </p>
            )}
          </div>
        )}
        <p className="soft">{COPY_NOTE}</p>
      </div>
    </div>
  );
}
