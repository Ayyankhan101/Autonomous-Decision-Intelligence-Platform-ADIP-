import { useEffect, useState, type ReactNode } from 'react';
import { Download } from 'lucide-react';
import { useCan } from '../../hooks/useAccess';
import { useLoad } from '../../hooks/useLoad';
import { loadError } from '../../lib/loadError';
import { words } from '../../lib/story';
import {
  CHAIN_CLOSING,
  NO_PERMISSION,
  chainRowStatus,
  chainVerdict,
  copyTestVerdict,
  offsetOfPosition,
  shortHash,
  stamp,
  type Verdict,
} from '../../lib/trust';
import { historyApi } from '../../services/history';
import type { ChainResponse, ChainRow, CopyTestResponse } from '../../types/history';
import { Empty, LoadProblem, Panel } from '../parts';
import { PageLink, StateBadge } from './bits';
import { useBusy } from './useBusy';
import './trust.css';

const PAGE = 25;

function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

const sentence = (action: string) => {
  const text = action.toLowerCase().replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const Result = ({ verdict, children }: { verdict: Verdict; children?: ReactNode }) => (
  <div role="status" className={`verify t-${verdict.tone}`}>
    <StateBadge status={verdict} />
    <div>
      <b>{verdict.title}</b>
      <p>{verdict.text}</p>
      {children}
    </div>
  </div>
);

function Details({ entry }: { entry: NonNullable<ChainRow['entry']> }) {
  const laya = entry.laya;
  return (
    <details className="row-more">
      <summary>Details</summary>
      <dl>
        <div>
          <dt>Reason</dt>
          <dd>{entry.reason || 'No reason recorded'}</dd>
        </div>
        {entry.decision_id && (
          <div>
            <dt>Decision</dt>
            <dd>{entry.decision_id}</dd>
          </div>
        )}
        <div>
          <dt>Policy version</dt>
          <dd>{entry.policy_version ?? 'Not recorded'}</dd>
        </div>
        {(entry.cited_clause || entry.reason_code) && (
          <div>
            <dt>Override basis</dt>
            <dd>{[entry.cited_clause, entry.reason_code && words(entry.reason_code)].filter(Boolean).join(', ')}</dd>
          </div>
        )}
        {entry.impact_tier && (
          <div>
            <dt>Impact tier</dt>
            <dd>{words(entry.impact_tier)}</dd>
          </div>
        )}
        {entry.context_code && (
          <div>
            <dt>Outside context</dt>
            <dd>{words(entry.context_code)}</dd>
          </div>
        )}
        {entry.break_glass && (
          <div>
            <dt>Break-glass</dt>
            <dd>Flagged for review after the event.</dd>
          </div>
        )}
        {laya?.laya_checkpoint && (
          <div>
            <dt>Laya advice, as recorded</dt>
            <dd>
              Status {laya.laya_status ?? 'not recorded'}. Suggested priority {laya.laya_suggested_priority ? words(laya.laya_suggested_priority) : 'none'}. Answer score{' '}
              {laya.laya_answer_confidence_priority == null ? 'none' : laya.laya_answer_confidence_priority.toFixed(2)}. The guardrail {laya.laya_guardrail_modified ? 'changed' : 'did not change'} the answer.
            </dd>
          </div>
        )}
        {entry.dry_run && (
          <div>
            <dt>Mode</dt>
            <dd>Dry run</dd>
          </div>
        )}
        <div>
          <dt>Previous hash</dt>
          <dd>
            <code>{entry.previous_hash}</code>
          </dd>
        </div>
        <div>
          <dt>This hash</dt>
          <dd>
            <code>{entry.entry_hash}</code>
          </dd>
        </div>
      </dl>
    </details>
  );
}

function Line({ row, chain, stale }: { row: ChainRow; chain: ChainResponse; stale: boolean }) {
  const status = chainRowStatus(row, chain, stale);
  const { entry } = row;
  return (
    <tr className={status.tone === 'red' ? 'bad' : undefined}>
      <th scope="row">{row.entry_id ?? `Position ${row.position}`}</th>
      {entry ? (
        <>
          <td>
            <time dateTime={entry.timestamp}>{stamp(entry.timestamp)}</time>
          </td>
          <td>
            {sentence(entry.action)} {entry.break_glass && <StateBadge status={{ tone: 'amber', word: 'Break-glass' }} />}
            {entry.incident_id && (
              <small>
                <PageLink view="history" params={{ case: entry.incident_id }}>
                  {entry.incident_id}
                </PageLink>
              </small>
            )}
            <Details entry={entry} />
          </td>
          <td>{entry.actor}</td>
          <td>
            <code title={entry.previous_hash}>{shortHash(entry.previous_hash)}</code>
          </td>
          <td>
            <code title={entry.entry_hash}>{shortHash(entry.entry_hash)}</code>
          </td>
        </>
      ) : (
        <td colSpan={5}>The stored record can no longer be read.</td>
      )}
      <td>
        <StateBadge status={status} />
      </td>
    </tr>
  );
}

function download(chain: ChainResponse) {
  const { checked_at, ok, entry_count, broken_at } = chain;
  const url = URL.createObjectURL(new Blob([JSON.stringify({ checked_at, ok, entry_count, broken_at }, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'audit-chain-result.json';
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * The server checks the whole chain every time that this opens, again on the button, and again when `version` changes
 * (new records, or the backend is back after it could not be reached).
 */
export function Chain({ version }: { version: number }) {
  const may = useCan('verify');
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), 300);
  const [offset, setOffset] = useState(0);
  const [runs, setRuns] = useState(0);
  // Every call checks the whole chain again. After half a second of waiting, the result on screen is no longer current.
  const { running: busy, late, track } = useBusy(500);
  const chain = useLoad(`${q}|${offset}`, (signal) => track(() => historyApi.chain({ limit: PAGE, offset, q: q || undefined }, signal)), `${version}:${runs}`);
  const [copy, setCopy] = useState<CopyTestResponse | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const test = () => {
    setTesting(true);
    setCopyError(null);
    historyApi
      .testCopy()
      .then(
        (result) => {
          setCopy(result);
          // The copy test found the real chain broken: the result on screen is out of date.
          if (!result.real_chain_ok) setRuns((count) => count + 1);
        },
        (failure: unknown) => setCopyError(loadError(failure)),
      )
      .finally(() => setTesting(false));
  };

  // The answer for another page or search keeps the verdict and the table in place while the new one loads.
  const shown = chain.data ?? chain.last;
  const stale = late || !!chain.error;
  const verdict = chainVerdict(shown, chain.error, late);
  const copyVerdict = copy && copyTestVerdict(copy);
  const first = shown && shown.total > 0 ? offset + 1 : 0;
  const last = shown ? Math.min(offset + PAGE, shown.total) : 0;
  return (
    <Panel
      title="Audit chain"
      note="Each record stores the hash of the one before it. Changing any old record breaks every link after it. The server recalculates every hash on each check."
      actions={
        <div className="row tight">
          <button type="button" className="btn primary" disabled={!may || busy} aria-describedby={may ? undefined : 'verify-why'} onClick={() => setRuns((count) => count + 1)}>
            {busy ? 'Checking…' : 'Verify all records'}
          </button>
          <button type="button" className="btn" disabled={!may || testing} aria-describedby={may ? undefined : 'verify-why'} onClick={test}>
            {testing ? 'Testing…' : 'Test with an edited copy'}
          </button>
        </div>
      }
    >
      {!may && (
        <p id="verify-why" className="soft">
          {NO_PERMISSION.verify}
        </p>
      )}
      {shown ? <Result verdict={verdict} /> : chain.loading && <p className="soft" role="status">Checking every record…</p>}
      {chain.error && <LoadProblem error={chain.error} retry={chain.retry} />}
      <div className="row tight">
        {shown && shown.ok === false && shown.broken_at != null && !q && (
          <button type="button" className="btn" onClick={() => setOffset(offsetOfPosition(shown.broken_at!, shown.total, PAGE))}>
            Show the broken record
          </button>
        )}
        {shown && shown.ok !== null && (
          <button type="button" className="btn" onClick={() => download(shown)}>
            <Download size={14} aria-hidden /> Download the result
          </button>
        )}
      </div>
      {copyVerdict && copy && (
        <Result verdict={copyVerdict}>
          <p className="soft">
            In the copy only, <code>{copy.original_value}</code> became <code>{copy.changed_value}</code>.
          </p>
        </Result>
      )}
      {copyError && <LoadProblem error={copyError} retry={test} />}
      <label className="field">
        <span>Search the records</span>
        <input
          type="search"
          maxLength={200}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setOffset(0);
          }}
          placeholder="Record, action, person or decision"
        />
      </label>
      {shown &&
        (shown.rows.length === 0 ? (
          <Empty title={shown.entry_count === 0 ? 'The chain has no records yet' : 'No record matches this search'}>
            {shown.entry_count === 0 ? 'Records appear when something is decided or closed.' : 'Change the words, or clear the search.'}
          </Empty>
        ) : (
          <>
            <div className="scroll-x" tabIndex={0} role="region" aria-label="Audit records" aria-busy={chain.loading}>
              <table className="chain">
                <thead>
                  <tr>
                    <th scope="col">Record</th>
                    <th scope="col">Time</th>
                    <th scope="col">What happened</th>
                    <th scope="col">By</th>
                    <th scope="col">Previous hash</th>
                    <th scope="col">This hash</th>
                    <th scope="col">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.rows.map((row) => (
                    <Line key={row.position} row={row} chain={shown} stale={stale} />
                  ))}
                </tbody>
              </table>
            </div>
            <nav className="pager" aria-label="Pages of audit records">
              <span>
                {first} to {last} of {shown.total}
              </span>
              <button type="button" className="btn" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                Newer
              </button>
              <button type="button" className="btn" disabled={offset + PAGE >= shown.total} onClick={() => setOffset(offset + PAGE)}>
                Older
              </button>
            </nav>
          </>
        ))}
      <p className="soft">{CHAIN_CLOSING}</p>
    </Panel>
  );
}
