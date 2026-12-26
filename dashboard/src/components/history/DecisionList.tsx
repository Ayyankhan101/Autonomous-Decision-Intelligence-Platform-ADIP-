import { useState, type MouseEvent } from 'react';
import { Download } from 'lucide-react';
import { openUrl } from '../../hooks/usePageParams';
import {
  EMPTY_TEXT,
  ORIGIN_LABEL,
  PAGE_SIZE,
  adviceText,
  emptyKind,
  fetchAllRows,
  finalDecision,
  pageText,
  rowTitle,
  signedBy,
  toCsv,
  toHistoryFilters,
  toJson,
  unitsText,
  withBom,
  type ListFilters,
} from '../../lib/history';
import { stamp } from '../../lib/historyRecord';
import { caseEnd } from '../../lib/historyText';
import { loadError } from '../../lib/loadError';
import { paramUrl } from '../../lib/views';
import { historyApi } from '../../services/history';
import type { HistoryListResponse, HistoryRow } from '../../types/history';
import { Empty } from '../parts';
import { FinalBadge, Go, PolicyBadge } from './bits';

const recordUrl = (uid: string) => paramUrl(window.location.href, { record: uid, case: null });

function download(name: string, type: string, text: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** The Decisions tab: one row for each stored record, 50 to a page, and an export of every row that matches. */
export function DecisionList({
  data,
  filters,
  offset,
  onOffset,
}: {
  data: HistoryListResponse;
  filters: ListFilters;
  offset: number;
  onOffset: (offset: number) => void;
}) {
  const [saving, setSaving] = useState<'csv' | 'json' | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const empty = EMPTY_TEXT[emptyKind(filters)];

  async function save(kind: 'csv' | 'json') {
    setSaving(kind);
    setStatus(null);
    try {
      const request = toHistoryFilters(filters);
      const { rows, total, truncated } = await fetchAllRows((from, limit) => historyApi.list(request, { offset: from, limit }));
      const name = `adip-decisions.${kind}`;
      if (kind === 'csv') download(name, 'text/csv;charset=utf-8', withBom(toCsv(rows)));
      else download(name, 'application/json', toJson(rows));
      setStatus({
        ok: true,
        text: truncated ? `Saved ${name} with the newest ${rows.length} of ${total} records.` : `Saved ${name} with ${rows.length} ${rows.length === 1 ? 'record' : 'records'}.`,
      });
    } catch (failure) {
      setStatus({ ok: false, text: `Nothing was saved. ${loadError(failure)}` });
    } finally {
      setSaving(null);
    }
  }

  const open = (event: MouseEvent, row: HistoryRow) => {
    if ((event.target as HTMLElement).closest('a')) return;
    // Selecting the text of a row is not a request to open it.
    if (window.getSelection()?.toString()) return;
    openUrl(recordUrl(row.uid));
  };

  return (
    <>
      <div className="row hx-list-head">
        <p className="soft" aria-live="polite">
          {pageText(data.total, data.offset, data.rows.length)}
        </p>
        <span className="hx-grow" />
        <button type="button" className="btn" disabled={saving !== null || data.total === 0} onClick={() => void save('csv')}>
          <Download size={14} aria-hidden /> {saving === 'csv' ? 'Saving…' : 'CSV'}
        </button>
        <button type="button" className="btn" disabled={saving !== null || data.total === 0} onClick={() => void save('json')}>
          <Download size={14} aria-hidden /> {saving === 'json' ? 'Saving…' : 'JSON'}
        </button>
      </div>
      {status && (
        <p className={status.ok ? 'soft' : 'err'} role="status">
          {status.text}
        </p>
      )}

      <div className="hx-box">
        <div className="scroll-x hx-table" tabIndex={0} role="region" aria-label="Decisions, newest first">
          <table>
            <caption className="sr">Decisions, newest first</caption>
            <thead>
              <tr>
                <th scope="col">Decision</th>
                <th scope="col">Incident</th>
                <th scope="col">AI advice</th>
                <th scope="col">Policy result</th>
                <th scope="col">Final decision</th>
                <th scope="col">Signed by</th>
                <th scope="col">Unit</th>
                <th scope="col">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => {
                const advice = adviceText(row);
                const { replaced } = finalDecision(row);
                return (
                  <tr key={row.uid} onClick={(event) => open(event, row)}>
                    <td>
                      <Go href={recordUrl(row.uid)} uid={row.uid}>
                        {row.decision_id}
                      </Go>
                      <small>{stamp(row.decided_at)}</small>
                      {!row.current_run && <small>Earlier run</small>}
                    </td>
                    <td>
                      <b>{rowTitle(row)}</b>
                      <small>
                        {row.incident_id} · {ORIGIN_LABEL[row.origin]}
                      </small>
                    </td>
                    <td>
                      {advice.text}
                      {advice.note && <small>{advice.note}</small>}
                    </td>
                    <td>
                      <PolicyBadge result={row.policy_result} />
                    </td>
                    <td>
                      <FinalBadge row={row} />
                      {replaced && <small>A later record replaced this</small>}
                    </td>
                    <td>{signedBy(row)}</td>
                    <td>{unitsText(row)}</td>
                    <td>{caseEnd(row)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {data.rows.length === 0 && <Empty title={empty.title}>{empty.body}</Empty>}
      </div>

      <nav className="hx-pager" aria-label="Pages of decisions">
        <button type="button" className="btn" disabled={offset <= 0} onClick={() => onOffset(Math.max(0, offset - PAGE_SIZE))}>
          Previous
        </button>
        <span className="soft">{pageText(data.total, data.offset, data.rows.length)}</span>
        <button type="button" className="btn" disabled={data.offset + data.rows.length >= data.total} onClick={() => onOffset(offset + PAGE_SIZE)}>
          Next
        </button>
      </nav>
      <p className="soft">Times are from the simulation clock. Stored from and Stored to filter by the real UTC date on which a record was stored. The UTC date can differ from your own date by some hours.</p>
    </>
  );
}
