import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowLeft, Car, CircleAlert, CircleCheck, CircleDot, FileText, User } from 'lucide-react';
import { useLoad } from '../../hooks/useLoad';
import { COPY_NOTE, ORIGIN_LABEL, fetchAllRows, newestOfCase, priorityOf, rowTitle, unitsText } from '../../lib/history';
import { arrivedAfter, auditNote, checksNote, layaModeOf, stamp, timelineOf, trustAuditUrl, unreadableCase, type TimelineKind } from '../../lib/historyRecord';
import { OVERRIDE_LABEL, POLICY_RESULT_LABEL, caseEnd } from '../../lib/historyText';
import { modelsRan } from '../../lib/cases';
import { adviceSource } from '../../lib/engine';
import { CONFIDENCE_GATE, list, typeName } from '../../lib/explain';
import { reportLines, warningText } from '../../lib/reports';
import { MODELS_READ } from '../../lib/stages';
import { words } from '../../lib/story';
import { paramUrl } from '../../lib/views';
import { historyApi } from '../../services/history';
import type { HistoryDetail, HistoryRow } from '../../types/history';
import { RulesApplied, UnitsCompared } from '../CasePanel';
import { PolicyCheckList } from '../PolicyChecks';
import { Empty, LoadProblem, More, Panel, PriorityBadge } from '../parts';
import { FinalBadge, Go, PolicyBadge } from './bits';

const score = (value: number | null | undefined) => (value == null ? 'none' : value.toFixed(2));
const backUrl = () => paramUrl(window.location.href, { record: null, case: null });

const BackLink = () => (
  <Go href={backUrl()} className="link">
    <ArrowLeft size={15} aria-hidden /> All decisions
  </Go>
);

/** `?record=`: one stored decision with everything that explains it. */
export function RecordPage({ uid, version }: { uid: string; version: number }) {
  const load = useLoad(uid, (signal) => historyApi.detail(uid, signal), version);
  const { data, error, retry } = load;
  const problem = error && <LoadProblem error={error} retry={retry} />;
  if (!data) {
    return (
      <>
        <BackLink />
        {problem ?? (
          <p className="soft" role="status">
            Loading the record…
          </p>
        )}
      </>
    );
  }
  return <RecordView key={data.row.uid} detail={data} problem={problem} />;
}

/**
 * `?case=`: the newest record of an incident in the current run. It is looked up once. The record then reloads on its
 * own, and says by itself when a later record of the case replaced it.
 */
export function CaseRecord({ incidentId, version }: { incidentId: string; version: number }) {
  // A case with no record yet is looked up again when the live state changes. Once found, it is not.
  const found = useRef<{ id: string; row: HistoryRow } | null>(null);
  const load = useLoad(
    'case:' + incidentId,
    async (signal) => {
      if (found.current?.id === incidentId) return found.current.row;
      // The search also matches units, names and places, so the answer is narrowed to this exact incident.
      const { rows } = await fetchAllRows((offset, limit) => historyApi.list({ q: incidentId, run: 'current' }, { offset, limit }, signal));
      const row = newestOfCase(rows, incidentId);
      if (row) found.current = { id: incidentId, row };
      return row;
    },
    version,
  );
  if (load.data) return <RecordPage uid={load.data.uid} version={version} />;
  return (
    <>
      <BackLink />
      {load.error ? (
        <LoadProblem error={load.error} retry={load.retry} />
      ) : load.loading ? (
        <p className="soft" role="status">
          Looking for the record…
        </p>
      ) : (
        <Empty title="No record of this case in the current run">
          No decision has been stored for {incidentId} in this run yet. An earlier run can use the same id for another case.
        </Empty>
      )}
    </>
  );
}

function RecordView({ detail, problem }: { detail: HistoryDetail; problem: ReactNode }) {
  const { row, decision } = detail;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <>
      <BackLink />
      <header className="hx-rec-h">
        <div>
          <h2 ref={heading} tabIndex={-1}>
            {rowTitle(row)}
          </h2>
          <p>
            {row.decision_id} · {row.incident_id} · decided {stamp(row.decided_at)} (simulated)
          </p>
        </div>
        <span className="hx-grow" />
        <PriorityBadge priority={priorityOf(row, decision)} />
        <FinalBadge row={row} />
        <Go href={trustAuditUrl(window.location.href, row.uid)} className="btn">
          Open in Trust &amp; Audit
        </Go>
      </header>
      {problem}
      {!row.current_run && (
        <p className="hx-note">This record is from an earlier run. The current run can use the same ids for other cases.</p>
      )}
      <div className="hx-rec-grid">
        <FinalPanel detail={detail} />
        <ReportsPanel detail={detail} />
        <Panel title="Why" note="The reasons as stored in this record.">
          {decision.reasons.length ? (
            <ul className="hx-list">
              {decision.reasons.map((reason, index) => (
                <li key={index}>{reason}</li>
              ))}
            </ul>
          ) : (
            <p className="soft">No reason was stored.</p>
          )}
          {decision.matched_rules.length > 0 && <RulesApplied decision={decision} />}
        </Panel>
        <Panel title="AI assessment and policy decision">
          <Voices detail={detail} />
        </Panel>
        {decision.unit_review && (
          <Panel title="Units compared">
            {decision.override && (
              <p className="soft">This record is signed. Its comparison can be the one that policy made, or one that the signature changed.</p>
            )}
            <UnitsCompared decision={decision} heldIds={decision.unit_review.units.filter((unit) => unit.selected).map((unit) => unit.resource_id)} />
          </Panel>
        )}
        <ChecksPanel detail={detail} />
        <TimelinePanel detail={detail} />
        <AuditPanel detail={detail} />
      </div>
    </>
  );
}

function FinalPanel({ detail }: { detail: HistoryDetail }) {
  const { row, decision, case_rows, closed_at } = detail;
  const signed = row.override_type;
  return (
    <Panel title="Final decision" note="What this record ended as.">
      <dl className="hx-kv">
        <div>
          <dt>Final decision</dt>
          <dd>
            <FinalBadge row={row} />
            {!row.latest && <small>A later record of this case replaced it.</small>}
          </dd>
        </div>
        <div>
          <dt>Policy result</dt>
          <dd>
            <PolicyBadge result={row.policy_result} />
            <small>What policy itself decided. A signature does not change it.</small>
          </dd>
        </div>
        <div>
          <dt>Priority</dt>
          <dd>
            <PriorityBadge priority={priorityOf(row, decision)} />
            {priorityOf(row, decision) === null && <small>Not decided, because the report was refused or a model failed.</small>}
          </dd>
        </div>
        {signed && (
          <div>
            <dt>Signed by</dt>
            <dd>
              {row.override_by ?? 'Name not stored'}
              <small>Signed at {stamp(row.decided_at)}, simulated time.</small>
              {row.override_reason && <span>Reason: {row.override_reason}</span>}
              {decision.override?.cited_clause && <small>Policy clause cited: {decision.override.cited_clause}</small>}
            </dd>
          </div>
        )}
        <div>
          <dt>Unit</dt>
          <dd>{unitsText(row)}</dd>
        </div>
        <div>
          <dt>Outcome</dt>
          <dd>
            {caseEnd(row)}
            {closed_at && <small>Closed at {stamp(closed_at)}, simulated time.</small>}
          </dd>
        </div>
      </dl>
      {case_rows.length > 1 && (
        <>
          <h3>Records of this case, in simulated time</h3>
          <ol className="hx-cases">
            {case_rows.map((item) => (
              <li key={item.uid}>
                {item.uid === row.uid ? <b>{item.decision_id}</b> : <Go href={paramUrl(window.location.href, { record: item.uid, case: null })}>{item.decision_id}</Go>}
                <span>
                  {item.override_type ? `${OVERRIDE_LABEL[item.override_type]} by ${item.override_by ?? 'a person'}` : `Policy: ${POLICY_RESULT_LABEL[item.policy_result]}`}
                  {item.uid === row.uid && ', this record'}
                </span>
                <time dateTime={item.decided_at}>{stamp(item.decided_at)}</time>
              </li>
            ))}
          </ol>
        </>
      )}
    </Panel>
  );
}

function ReportsPanel({ detail }: { detail: HistoryDetail }) {
  const { row, reports, validations } = detail;
  const title = reports.length > 1 ? 'Original reports' : 'Original report';
  if (unreadableCase(detail)) {
    return (
      <Panel title={title}>
        <p>The report could not be read, so it was not used. Its type, place and time are not shown.</p>
        <ul className="rules">
          {validations
            .flatMap((result) => result.hard_errors)
            .map(({ code, message }, index) => (
              <li key={index}>
                <p>{message}</p>
                <code>{code}</code>
              </li>
            ))}
        </ul>
      </Panel>
    );
  }
  if (reports.length === 0) {
    return (
      <Panel title={title}>
        <p className="soft">No report was stored for this case.</p>
      </Panel>
    );
  }
  const lines = reportLines(reports);
  const conflicts = lines[0].flatMap((line, index) => (lines.some((report) => report[index].mark === 'conflict') ? [line.label.toLowerCase()] : []));
  const differs = lines.some((report) => report.some((line) => line.mark === 'differs'));
  const refused = validations.filter((result) => result.hard_errors.length > 0).length;
  return (
    <Panel title={title} note="Everything stored for this case. Times are simulated. Reports can be newer than this record.">
      {conflicts.length > 0 && (
        <p className="hx-verdict">
          <CircleAlert size={15} aria-hidden /> The reports disagree about {list(conflicts)}. Neither is treated as false.
        </p>
      )}
      <ol className="hx-reports">
        {reports.map((report, index) => {
          const warnings = validations.find((result) => result.event_id === report.event_id)?.soft_warnings ?? [];
          return (
            <li key={report.event_id}>
              <h4>
                <span>
                  {reports.length > 1 && `${index + 1}. `}
                  {report.source_id}
                </span>
                <time dateTime={report.simulated_time}>{stamp(report.simulated_time)}</time>
              </h4>
              {arrivedAfter(report, row.decided_at) && <small>This report arrived after this record.</small>}
              <dl className="hx-facts">
                {lines[index].map(({ label, value, mark }) => (
                  <div key={label} className={mark ?? undefined}>
                    <dt>{label}</dt>
                    <dd>
                      <span className={label === 'Zone' || label === 'Severity' ? 'zone' : undefined}>{value}</span>
                      {mark && <small>{mark === 'conflict' ? 'The reports disagree' : 'Differs'}</small>}
                    </dd>
                  </div>
                ))}
                <div>
                  <dt>Point on the map</dt>
                  <dd>
                    {report.location.lat.toFixed(3)}, {report.location.lon.toFixed(3)}
                  </dd>
                </div>
                <div>
                  <dt>Note</dt>
                  <dd>{report.reported_attributes.notes || 'None'}</dd>
                </div>
              </dl>
              {warnings.map((finding) => (
                <p key={finding.code} className="soft">
                  Warning: {warningText(finding)}
                </p>
              ))}
            </li>
          );
        })}
      </ol>
      {reports.length === 1 && <p className="soft">One report. No second source confirms it.</p>}
      {refused > 0 && (
        <p className="soft">
          {refused === 1 ? '1 more report' : `${refused} more reports`} failed the input checks and {refused === 1 ? 'is' : 'are'} not shown.
        </p>
      )}
      {differs && <p className="soft">“Differs” marks a fact that the system does not compare, so it caused no hold.</p>}
      <p className="soft">
        {reports.length > 1 && 'Of these reports, the classifier, the traffic model and Laya read the facts of the first one only. '}
        If nobody chose a point, the point is an estimate near the centre of the zone, and the record does not say which.
      </p>
    </Panel>
  );
}

/** The classifier, Laya and policy keep their own words. A signed person is a fourth voice, after policy. */
function Voices({ detail }: { detail: HistoryDetail }) {
  const { row, decision } = detail;
  const { override } = decision;
  const ran = modelsRan(decision);
  const { severity } = decision.signals;
  const { laya } = decision;
  const mode = laya?.status === 'ok' ? layaModeOf(detail) : null;
  const priority = priorityOf(row, decision);
  return (
    <>
      {!ran && <p>The input checks rejected this report, so the classifier, Laya and the confidence scores did not run on it.</p>}
      <div className="hx-who">
        {ran && (
          <>
            <div>
              <h4>Severity classifier</h4>
              {severity.status === 'ok' && severity.prediction ? (
                <p>
                  Rates this <b>{words(severity.prediction)}</b>.
                </p>
              ) : (
                <p>Gave no usable rating.</p>
              )}
              <small>Score {score(severity.confidence)}: how sure the classifier is of its own answer.</small>
            </div>
            <div>
              <h4>Laya, AI adviser</h4>
              {laya?.status === 'ok' && laya.suggested_priority ? (
                <p>
                  Suggests <b>{words(laya.suggested_priority)}</b>
                  {laya.recommended_resource_type && ` and ${typeName(laya.recommended_resource_type)}`}, and{' '}
                  {laya.suggested_needs_human_review ? 'asks for a person' : 'does not ask for a person'}.
                </p>
              ) : (
                <p>Gave no usable advice.</p>
              )}
              <small>
                Score {score(decision.laya_answer_confidence)}. It is not calibrated on real incidents.{' '}
                {adviceSource(laya) || (mode === 'mock' && 'Laya was in demonstration mode when it gave this answer, where the score is a fixed test value.')}
              </small>
            </div>
          </>
        )}
        <div>
          <h4>Policy guardrail</h4>
          <p>
            <b>{POLICY_RESULT_LABEL[row.policy_result]}</b>
            {override
              ? row.policy_result === 'rejected'
                ? '.'
                : `. Priority before the signature: ${words(override.previous_priority)}.`
              : priority
                ? `, ${words(priority)} priority.`
                : '.'}
          </p>
          <small>Fixed rules, so it has no score. Only this step or a person can allow a dispatch.</small>
        </div>
        {override && (
          <div>
            <h4>A person</h4>
            <p>
              <b>{OVERRIDE_LABEL[override.override_type]}</b>
              {priority && `, ${words(priority)} priority`}.
            </p>
            <small>Signed by {override.operator_id}, after the policy decision.</small>
          </div>
        )}
      </div>
      {ran && <Confidence detail={detail} />}
      {ran && (
        <p className="soft">
          {MODELS_READ} None of them reads the text of a note. A score is not a guarantee.
        </p>
      )}
    </>
  );
}

function Confidence({ detail }: { detail: HistoryDetail }) {
  const { decision } = detail;
  const overall = decision.overall_confidence;
  if (overall == null) return <p className="soft">No overall confidence was recorded for this decision.</p>;
  const { severity, traffic, data_quality } = decision.signals;
  return (
    <div className="hx-confidence">
      <p>
        Overall confidence is <b>{score(overall)}</b>. It is the lowest of the three scores below. Under {CONFIDENCE_GATE.toFixed(2)}, a person must
        decide.
      </p>
      <dl>
        <div>
          <dt>Severity classifier</dt>
          <dd>{score(severity.confidence)}</dd>
        </div>
        <div>
          <dt>Traffic model</dt>
          <dd>{score(traffic.confidence)}</dd>
        </div>
        <div>
          <dt>Data quality</dt>
          <dd>{score(1 - data_quality.data_quality_score)}</dd>
        </div>
      </dl>
    </div>
  );
}

function ChecksPanel({ detail }: { detail: HistoryDetail }) {
  const { heading, empty } = checksNote(detail);
  return (
    <Panel title="Policy checks">
      {heading && <p>{heading}</p>}
      {detail.checks.length > 0 && <PolicyCheckList checks={detail.checks} />}
      {empty && <p className="soft">{empty}</p>}
    </Panel>
  );
}

const KIND: Record<TimelineKind, { icon: typeof FileText; word: string }> = {
  report: { icon: FileText, word: 'Report' },
  decision: { icon: CircleDot, word: 'Decision' },
  override: { icon: User, word: 'Signature' },
  trip: { icon: Car, word: 'Simulated trip' },
  close: { icon: CircleCheck, word: 'Closed' },
};

function TimelinePanel({ detail }: { detail: HistoryDetail }) {
  const items = timelineOf(detail);
  const { row } = detail;
  return (
    <Panel title="Timeline" note="Times are from the simulation clock. Trip steps are simulated, not GPS.">
      <ol className="hx-timeline">
        {items.map((item) => {
          const { icon: Icon, word } = KIND[item.kind];
          return (
            <li key={item.key} className={item.here ? 'here' : undefined}>
              <Icon size={16} aria-hidden />
              <div>
                <b>
                  <span className="sr">{word}: </span>
                  {item.text}
                </b>
                {item.detail && <small>{item.detail}</small>}
                {item.here && <small>This record</small>}
              </div>
              <time dateTime={item.time}>{stamp(item.time)}</time>
            </li>
          );
        })}
      </ol>
      {row.case_state === 'unfinished' && <p className="soft">The case was not finished. The run ended first, so there is no closing step.</p>}
      {row.case_state === 'open' && <p className="soft">The case is still open.</p>}
    </Panel>
  );
}

function AuditPanel({ detail }: { detail: HistoryDetail }) {
  const { row, audit } = detail;
  const note = auditNote(detail);
  return (
    <Panel title="Audit records" note="The entries that name a decision of this case. Times are as the audit log stored them.">
      {note ? (
        <p className="soft">{note}</p>
      ) : (
        <ul className="hx-audit">
          {audit.map((entry) => (
            <li key={entry.entry_id}>
              <b>
                {words(entry.action)} by {entry.actor}
              </b>
              <time dateTime={entry.timestamp}>{stamp(entry.timestamp)}</time>
              {entry.reason && <p>{entry.reason}</p>}
            </li>
          ))}
        </ul>
      )}
      <p className="soft">{COPY_NOTE}</p>
      <More title="Record details">
        <dl className="hx-kv">
          <div>
            <dt>Source</dt>
            <dd>{ORIGIN_LABEL[row.origin]}</dd>
          </div>
          <div>
            <dt>Run</dt>
            <dd>{row.current_run ? 'This run' : 'An earlier run'}</dd>
          </div>
          <div>
            <dt>Stored</dt>
            <dd>{stamp(row.recorded_at)}, real time.</dd>
          </div>
          {audit.map((entry) => (
            <div key={entry.entry_id}>
              <dt>Entry {entry.entry_id}</dt>
              <dd>
                <code title={entry.entry_hash}>{entry.entry_hash.slice(0, 16)}…</code>
              </dd>
            </div>
          ))}
        </dl>
      </More>
    </Panel>
  );
}
