import { useState } from 'react';
import { useLoad } from '../../hooks/useLoad';
import { ruleText } from '../../lib/explain';
import { otherRecords, recordLabel, stamp, traceSteps, type TraceStep } from '../../lib/trust';
import { historyApi } from '../../services/history';
import type { HistoryDetail } from '../../types/history';
import { Empty, LoadProblem, More, Panel } from '../parts';
import { PolicyCheckList } from '../PolicyChecks';
import { PageLink, StateBadge } from './bits';
import { UnitComparisonView } from './UnitComparison';
import './trust.css';

/** The extra proof of one step, shown when the reader opens it. */
function Proof({ step, detail }: { step: TraceStep; detail: HistoryDetail }) {
  const { decision, checks, row } = detail;
  if (step.id === 'checks' && checks.length > 0) {
    return (
      <More title="The checks, one by one">
        <PolicyCheckList checks={checks} />
      </More>
    );
  }
  if (step.id === 'units') {
    return (
      <More title="Units compared">
        <UnitComparisonView decision={decision} />
      </More>
    );
  }
  if (step.id === 'policy' && !row.override_type && decision.matched_rules.length > 0) {
    return (
      <More title="Rules that applied">
        <ul className="rules">
          {decision.matched_rules.map((rule) => (
            <li key={rule}>
              <p>{ruleText(rule)}</p>
              <code>{rule}</code>
            </li>
          ))}
        </ul>
      </More>
    );
  }
  return null;
}

/** How one stored decision was made, step by step, and who or what acted in each step. */
export function Trace({ version, record, onPick }: { version: number; record: string | null; onPick: (uid: string | null) => void }) {
  const list = useLoad('trace-list', (signal) => historyApi.list({}, { limit: 100 }, signal), version);
  // Without a chosen record the newest one opens, and stays open when newer ones arrive.
  const [newest, setNewest] = useState<string | null>(null);
  const first = list.data?.rows[0]?.uid ?? null;
  if (newest === null && first !== null) setNewest(first);
  const uid = record ?? newest;
  const pick = (next: string | null) => {
    setNewest(null);
    onPick(next);
  };
  const loaded = useLoad(uid, (signal) => historyApi.detail(uid!, signal), version);
  // While another record loads, the one on screen stays, dimmed, so that the picker keeps the keyboard focus.
  const detail = loaded.data ?? (loaded.loading ? loaded.last : null);

  if (!uid) {
    return (
      <Panel title="How one decision was made">
        {list.error ? (
          <LoadProblem error={list.error} retry={list.retry} />
        ) : list.loading ? (
          <p className="soft" role="status">Loading the record…</p>
        ) : (
          <Empty title="No decision is stored yet">A decision appears here after policy has judged a report.</Empty>
        )}
      </Panel>
    );
  }

  const options: [string, string][] = (list.data?.rows ?? []).map((row) => [row.uid, recordLabel(row)]);
  if (!options.some(([value]) => value === uid)) options.unshift([uid, detail ? recordLabel(detail.row) : uid]);
  const picker = (
    <label className="field">
      <span className="sr">Decision</span>
      <select value={uid} onChange={(event) => pick(event.target.value)}>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
  if (!detail) {
    return (
      <Panel title="How one decision was made" actions={picker}>
        {loaded.error ? (
          <>
            <LoadProblem error={loaded.error} retry={loaded.retry} />
            {record && (
              <button type="button" className="link" onClick={() => pick(null)}>
                Show the newest decision
              </button>
            )}
          </>
        ) : (
          <p className="soft" role="status">Loading the record…</p>
        )}
      </Panel>
    );
  }
  const steps = traceSteps(detail);
  const records = otherRecords(detail);
  return (
    <Panel
      title="How one decision was made"
      note={`Read top to bottom. Every line comes from the stored record. Times are simulated. This record was stored at ${stamp(detail.row.recorded_at)}, real time.`}
      actions={picker}
    >
      {loaded.error && <LoadProblem error={loaded.error} retry={loaded.retry} />}
      {list.error && <LoadProblem error={list.error} retry={list.retry} />}
      <ol className="trace" aria-busy={loaded.loading}>
        {steps.map((step) => (
          <li key={step.id}>
            <i aria-hidden />
            <div className="trace-main">
              <h3>
                {step.title} {step.note && <StateBadge status={step.note} />}
              </h3>
              <p>{step.text}</p>
              <dl className="trace-meta">
                <div>
                  <dt>Who acted</dt>
                  <dd>{step.actor}</dd>
                </div>
                {step.stored && (
                  <div>
                    <dt>Stored value</dt>
                    <dd>
                      <code>{step.stored}</code>
                    </dd>
                  </div>
                )}
                {step.time && (
                  <div>
                    <dt>Simulated time</dt>
                    <dd>
                      <time dateTime={step.time}>{stamp(step.time)}</time>
                    </dd>
                  </div>
                )}
              </dl>
              <Proof step={step} detail={detail} />
            </div>
          </li>
        ))}
      </ol>
      {records.length > 1 && (
        <section aria-label="Records of this case">
          <h3>Records of this case, oldest first</h3>
          <ul className="records">
            {records.map((item) => (
              <li key={item.uid}>
                <button type="button" className="link" aria-current={item.current ? 'true' : undefined} aria-disabled={item.current} onClick={() => !item.current && pick(item.uid)}>
                  {item.decisionId}: {item.what}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="soft">
        {!detail.audit_available
          ? 'The newest audit record of this run was not found, or the file could not be read. It may be another file, or records may have been changed or removed.'
          : detail.audit.length === 0
            ? 'No audit record names a decision of this case.'
            : `${detail.audit.length} audit ${detail.audit.length === 1 ? 'record names' : 'records name'} a decision of this case.`}
      </p>
      <div className="row">
        <PageLink view="history" params={{ record: detail.row.uid }} className="btn primary">
          Open full record
        </PageLink>
        <PageLink view="audit" params={{ tab: 'chain' }} className="btn">
          Check the audit chain
        </PageLink>
      </div>
    </Panel>
  );
}
