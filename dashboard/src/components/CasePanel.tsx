import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, Box, ChevronRight, CircleAlert, FileText } from 'lucide-react';
import { useCan } from '../hooks/useAccess';
import { useIncidentDetail, type LoadedDetail } from '../hooks/useIncidentDetail';
import { useLoad } from '../hooks/useLoad';
import { assessedRecord, auditOf, comparisonRecord, disagreements, reportsDisagree, type Case } from '../lib/cases';
import { CONFIDENCE_GATE, explainCase, list, ruleText, typeName, unitName } from '../lib/explain';
import { whatNow } from '../lib/now';
import { isUnreadable, reportLines, reportedAt, warningText } from '../lib/reports';
import { MODELS_READ, progressSummary, stagesOf } from '../lib/stages';
import { outcome, words } from '../lib/story';
import { clockTime, distance, duration } from '../lib/time';
import { NO_PERMISSION, checkSummary } from '../lib/trust';
import { historyApi } from '../services/history';
import type { DecisionRecord, OverrideType, Priority } from '../types/api';
import { DecisionStages } from './DecisionStages';
import { IncidentInspector } from './IncidentInspector';
import { followUnit } from './ops/followUnit';
import { useTravel } from './ops/journeys';
import type { OpsSnapshot } from './ops/opsData';
import { CaseName, LoadProblem, More, PriorityBadge, StatusBadge, TypeIcon } from './parts';
import { PolicyCheckList } from './PolicyChecks';
import { UnitComparisonView } from './trust/UnitComparison';

interface CasePanelProps {
  item: Case;
  snapshot: OpsSnapshot;
  onBack: () => void;
  /** Opens the signed override form with this action already chosen. */
  onOverride: (type?: OverrideType) => void;
  onCloseIncident: () => void;
  /** Opens the 3D view. Absent in that view, where the case is already shown. */
  onFollow?: () => void;
  onOpenRecord: () => void;
}

const score = (value: number | null | undefined) => (value == null ? 'none' : value.toFixed(2));

export function CasePanel(props: CasePanelProps) {
  const { item, snapshot, onBack, onOverride, onCloseIncident, onOpenRecord } = props;
  const { incident, history, decision, units } = item;
  const { state, auditEntries, resources } = snapshot;
  const id = incident.incident_id;
  const heading = useRef<HTMLHeadingElement>(null);
  // Opening a case replaces the list, so keyboard focus must follow it.
  useEffect(() => heading.current?.focus(), [id]);

  const audit = auditOf(item, auditEntries);
  const disagree = reportsDisagree(item);
  const loaded = useIncidentDetail(item);
  const stages = stagesOf(item, { execution: state?.execution, live: state?.feed_mode === 'live', audit, detail: loaded.detail });

  return (
    <>
      <header className="side-h">
        <button type="button" className="link" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden /> All incidents
        </button>
        <div className="title-row">
          <TypeIcon incident={incident} priority={item.priority} />
          <div>
            <h2 ref={heading} tabIndex={-1}>
              <CaseName incident={incident} />
            </h2>
            <p>
              {id} · {reportedAt(incident, state?.simulated_time)}
            </p>
          </div>
        </div>
        <div className="row tight">
          <PriorityBadge priority={item.priority} />
          <StatusBadge status={item.status} />
        </div>
      </header>

      {/* The key gives each case its own open sections and scroll position. */}
      <div className="side-b" key={id} tabIndex={0} role="region" aria-label="Incident details">
        <NowBox {...props} />
        <PeopleSteps history={history} audit={audit} />
        {disagree && (
          <More title="The reports" open>
            <Reports item={item} loaded={loaded} disagree />
          </More>
        )}
        <More title={`Progress, step by step: ${progressSummary(stages)}`}>
          <DecisionStages stages={stages} />
        </More>
        {decision && (
          <>
            <More title="Why this recommendation" open={!disagree}>
              <Explanation item={item} layaMode={state?.laya_mode} />
            </More>
            <More title="AI assessment and policy decision">
              <Assessment policy={item.policy} assessed={assessedRecord(item)} latest={decision} priority={item.priority} layaMode={state?.laya_mode} />
            </More>
            <More title="Units compared">
              <UnitsCompared decision={comparisonRecord(item) ?? item.policy ?? decision} heldIds={units.map((unit) => unit.resource_id)} />
            </More>
            <CheckSection incidentId={id} decision={decision} />
            <More title="Policy rules that applied">
              <RulesApplied decision={decision} />
            </More>
          </>
        )}
        {!disagree && (
          <More title={incident.report_count > 1 ? 'The reports' : 'The report'}>
            <Reports item={item} loaded={loaded} disagree={false} />
          </More>
        )}
        <More title="Audit records">
          {audit.length === 0 && <p className="soft">No record among the latest {auditEntries.length} entries.</p>}
          <ul className="rules">
            {audit.map((entry) => (
              <li key={entry.entry_id}>
                <p>
                  {words(entry.action)} by {entry.actor}, {clockTime(entry.timestamp)}
                </p>
                <code title={entry.entry_hash}>
                  {entry.entry_id} · {entry.entry_hash.slice(0, 16)}…
                </code>
              </li>
            ))}
          </ul>
          {decision && (
            <button type="button" className="btn" onClick={onOpenRecord}>
              <FileText size={15} aria-hidden /> Open decision record
            </button>
          )}
        </More>
        <details className="more operations-technical">
          <summary>Full technical record</summary>
          <IncidentInspector
            incident={incident}
            decision={decision}
            policy={item.policy}
            priority={item.priority}
            resources={resources}
            auditEntries={auditEntries}
            onOpenOverrideModal={() => onOverride()}
            onOpenResolveModal={onCloseIncident}
          />
        </details>
      </div>
    </>
  );
}

const SEND: Partial<Record<Case['status'], string>> = {
  held: 'Approve and send a unit',
  no_dispatch: 'Send a unit anyway',
};

type NowBoxProps = Pick<CasePanelProps, 'item' | 'snapshot' | 'onOverride' | 'onCloseIncident' | 'onFollow'> & {
  /** The Presenter offers only the decisions that its story explains. */
  presenting?: boolean;
};
export function NowBox({ item, snapshot, onOverride, onCloseIncident, onFollow, presenting = false }: NowBoxProps) {
  const { status, movement, decision } = item;
  const closing = auditOf(item, snapshot.auditEntries).find((entry) => entry.action === 'INCIDENT_RESOLVED');
  const now = whatNow(item, snapshot.state, closing);
  const waiting = status === 'held' || status === 'shortage' || status === 'no_unit' || status === 'no_dispatch';
  // A presented trip closes the case when it ends, so a close button there would only cut the story short.
  const ends = presenting && movement.length > 0 && status !== 'stuck';
  const responding = status === 'assigned' || status === 'travelling' || status === 'on_scene' || status === 'stuck';
  // On a held case that still has its unit, an approval confirms that unit. The backend sends no second one.
  const confirms = status === 'held' && item.units.length > 0;
  const canSend = waiting && (item.units.length === 0 || confirms);
  // A button that the role may not use stays visible and says why. The server refuses the request as well.
  const mayDecide = useCan('decide');
  const mayClose = useCan('resolve');
  const why = useId();
  const decide = mayDecide ? {} : { disabled: true, title: NO_PERMISSION.decide, 'aria-describedby': `${why}-decide` };
  const close = mayClose ? {} : { disabled: true, title: NO_PERMISSION.resolve, 'aria-describedby': `${why}-resolve` };
  const decisions = !!decision && (waiting || status === 'rejected' || (!presenting && status !== 'closed'));
  const closes = responding && !ends;
  const travel = useTravel();
  const follow = () => {
    const moving = movement.find((trip) => trip.phase !== 'returning') ?? movement[0];
    const unit = snapshot.resources.find((resource) => resource.resource_id === moving?.resource_id);
    if (unit) followUnit(unit, travel?.journeys.get(unit.resource_id)?.point);
    onFollow?.();
  };
  return (
    <section className={'now n-' + now.tone} aria-label="What happens now">
      <div aria-live="polite">
        <h3>{now.title}</h3>
        <p>{now.text}</p>
      </div>
      {movement
        // A closed case can still have a unit on its way back. That is not a trip to this place.
        .filter((unit) => status !== 'closed' && unit.progress != null && unit.eta_s != null)
        .map((unit) => (
          <div className="trip" key={unit.resource_id}>
            <progress max={1} value={unit.progress!} aria-label={`${unit.resource_id} simulated journey`} />
            <small>
              {unitName(unit.resource_id, unit.category)}: about {duration(unit.eta_s!)}, {distance(unit.remaining_m ?? 0)} left
            </small>
          </div>
        ))}
      <div className="row">
        {canSend && decision && (
          <button type="button" className={'btn' + (status === 'no_dispatch' ? '' : ' primary')} onClick={() => onOverride('ASSIGN_RESOURCES')} {...decide}>
            {confirms ? 'Approve and keep the unit' : (SEND[status] ?? 'Try to send a unit')}
          </button>
        )}
        {(waiting || status === 'rejected') && decision && (
          <button type="button" className={'btn' + (status === 'rejected' ? ' primary' : '')} onClick={() => onOverride('DISMISS_INCIDENT')} {...decide}>
            {status === 'held' ? 'Reject and close' : 'Close without dispatch'}
          </button>
        )}
        {status === 'held' && decision && (
          <button type="button" className="btn" onClick={() => onOverride('ESCALATE_TO_HUMAN')} {...decide}>
            Ask for more verification
          </button>
        )}
        {responding && !ends && (
          <button type="button" className={'btn' + (status === 'on_scene' || status === 'stuck' ? ' primary' : '')} onClick={onCloseIncident} {...close}>
            Close incident
          </button>
        )}
        {(status === 'travelling' || status === 'on_scene') && onFollow && (
          <button type="button" className="btn" onClick={follow}>
            <Box size={15} aria-hidden /> Follow in 3D
          </button>
        )}
        {!presenting && decision && status !== 'closed' && status !== 'rejected' && (
          <button type="button" className="btn" onClick={() => onOverride('CHANGE_PRIORITY')} {...decide}>
            Change decision
          </button>
        )}
      </div>
      {decisions && !mayDecide && (
        <p id={`${why}-decide`} className="soft">
          {NO_PERMISSION.decide}
        </p>
      )}
      {closes && !mayClose && (
        <p id={`${why}-resolve`} className="soft">
          {NO_PERMISSION.resolve}
        </p>
      )}
    </section>
  );
}

const DID: Record<OverrideType, string> = {
  CHANGE_PRIORITY: 'Changed the priority',
  ASSIGN_RESOURCES: 'Approved a response',
  DISMISS_INCIDENT: 'Dismissed the case',
  ESCALATE_TO_HUMAN: 'Asked for another check. A person must still decide',
  MARK_DATA_UNTRUSTED: 'Marked the data as untrusted',
  OVERRIDE_AUTOMATION_HOLD: 'Lifted the hold. This does not send a unit',
};

export function PeopleSteps({ history, audit }: { history: DecisionRecord[]; audit: OpsSnapshot['auditEntries'] }) {
  const steps = [
    ...history.flatMap(({ decision_id, override }) =>
      override ? [{ key: decision_id, what: DID[override.override_type], who: override.operator_id, why: override.reason, at: override.timestamp }] : [],
    ),
    ...audit
      .filter((entry) => entry.action === 'INCIDENT_RESOLVED' && entry.actor !== 'system')
      .map((entry) => ({ key: entry.entry_id, what: 'Closed the incident', who: entry.actor, why: entry.reason, at: entry.timestamp })),
  ];
  if (!steps.length) return null;
  return (
    <More title="What people decided" open>
      <ol className="progress-list">
        {steps.map((step) => (
          <li key={step.key}>
            <b>{step.what}</b>
            <time dateTime={step.at}>{clockTime(step.at)}</time>
            <p>{step.why}</p>
            <small>{step.who}</small>
          </li>
        ))}
      </ol>
    </More>
  );
}

export const Explanation = ({ item, layaMode }: { item: Case; layaMode?: string }) => (
  <dl className="explain">
    {explainCase(item, layaMode).map(({ question, answer }) => (
      <div key={question}>
        <dt>{question}</dt>
        <dd>{answer}</dd>
      </div>
    ))}
  </dl>
);

export const RulesApplied = ({ decision }: { decision: DecisionRecord }) => (
  <>
    <ul className="rules">
      {decision.matched_rules.map((rule) => (
        <li key={rule}>
          <p>{ruleText(rule)}</p>
          <code>{rule}</code>
        </li>
      ))}
    </ul>
    <p className="soft">
      Policy version {decision.policy_version}. This list names only the rules that applied. All of the checks, including the
      ones that passed, are on the decision record.
    </p>
  </>
);

/**
 * The classifier, Laya and policy each keep their own words, so they are read from the record that
 * policy wrote. A signed override is a separate voice: its record copies theirs and changes the outcome.
 */
export function Assessment({
  policy,
  assessed,
  latest,
  priority,
  layaMode,
}: {
  policy: DecisionRecord | null;
  /** The newest record with answers of the models. */
  assessed: DecisionRecord | null;
  latest: DecisionRecord;
  /** Null when nobody decided one. */
  priority: Priority | null;
  layaMode?: string;
}) {
  const { override } = latest;
  return (
    <>
      {policy && policy !== assessed && (
        <p>
          The input checks rejected {assessed ? 'the newest report' : 'this report'}, so the classifier, Laya and the confidence scores did
          not run on it.
          {assessed && ` The answers below are from the decision at ${clockTime(assessed.decision_time_simulated)}.`}
        </p>
      )}
      {assessed && (
        <>
          {assessed.state === 'REJECTED_INPUT' && (
            <p>A report of this case failed the input checks, so policy did not use the answers below.</p>
          )}
          <ThreeVoices decision={assessed} layaMode={layaMode} />
          <Confidence decision={assessed} />
          <p className="soft">
            {MODELS_READ} None of them reads the text of a note. A score is not a guarantee.
          </p>
        </>
      )}
      {override && (
        <div className="who">
          <div>
            <h4>A person</h4>
            <p>
              <b>{DID[override.override_type]}</b>
              {priority && `, ${words(priority)} priority`}.
            </p>
            <small>Signed by {override.operator_id}, after the policy decision.</small>
          </div>
        </div>
      )}
    </>
  );
}

function ThreeVoices({ decision, layaMode }: { decision: DecisionRecord; layaMode?: string }) {
  const { severity } = decision.signals;
  const { laya } = decision;
  return (
    <div className="who">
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
          Score {score(decision.laya_answer_confidence)}. It is not calibrated.
          {layaMode === 'mock' &&
            ' Laya is in mock mode now, where the score is a fixed test value. The record does not say which mode gave this answer.'}
        </small>
      </div>
      <div>
        <h4>Policy guardrail</h4>
        <p>
          <b>{outcome[decision.state]}</b>
          {severity.status === 'ok' && `, ${words(decision.priority)} priority`}.
        </p>
        <small>Fixed rules, so it has no score. Only this step or a person can allow a dispatch.</small>
      </div>
    </div>
  );
}

function Confidence({ decision }: { decision: DecisionRecord }) {
  const overall = decision.overall_confidence;
  if (overall == null) return <p className="soft">No overall confidence was recorded for this decision.</p>;
  const { severity, traffic, data_quality } = decision.signals;
  return (
    <div className="confidence">
      <p>
        Overall confidence is <b>{score(overall)}</b>. It is the lowest of the three scores below. Under{' '}
        {CONFIDENCE_GATE.toFixed(2)}, a person must decide.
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

export const UnitsCompared = ({ decision, heldIds }: { decision: DecisionRecord; heldIds: string[] }) => (
  <UnitComparisonView decision={decision} heldIds={heldIds} />
);

/**
 * A section like `More`, but its request starts when the reader first opens it. The API limits the requests a minute,
 * and a closed section would otherwise ask for every case that is looked at.
 */
function CheckSection({ incidentId, decision }: { incidentId: string; decision: DecisionRecord }) {
  const [opened, setOpened] = useState(false);
  return (
    <details className="more" onToggle={(event) => event.currentTarget.open && setOpened(true)}>
      <summary>
        <ChevronRight size={15} aria-hidden /> Policy checks
      </summary>
      <div>{opened && <CaseChecks incidentId={incidentId} decision={decision} />}</div>
    </details>
  );
}

/** The named policy checks of the newest decision of a case, as the backend stored them. */
function CaseChecks({ incidentId, decision }: { incidentId: string; decision: DecisionRecord }) {
  const { data, error, retry } = useLoad(incidentId, (signal) => historyApi.checks(incidentId, signal), decision.decision_id);
  if (!data) return error ? <LoadProblem error={error} retry={retry} /> : <p className="soft" role="status">Loading the checks…</p>;
  return (
    <>
      {error && <LoadProblem error={error} retry={retry} />}
      {data.checks.length === 0 ? (
        <p className="soft">
          {data.decision_id ? `No checks are stored for decision ${data.decision_id}.` : 'No decision has been made for this case yet, so no check has run.'}
        </p>
      ) : (
        <>
          <p className="soft">
            Checks of decision {data.decision_id}. {checkSummary(data.checks)}
            {decision.override && " A person's change runs no checks."}
          </p>
          <PolicyCheckList checks={data.checks} />
        </>
      )}
    </>
  );
}

/** Every accepted report with the lines that differ, so a person can compare them before deciding. */
export function Reports({
  item,
  loaded,
  disagree,
  firstOnly = false,
}: {
  item: Case;
  loaded: LoadedDetail;
  disagree: boolean;
  /** Shows the report that opened the case, as it stood before any other one. */
  firstOnly?: boolean;
}) {
  const { incident } = item;
  const { detail, error, retry } = loaded;
  const verdict = disagree && (
    <p className="verdict">
      <CircleAlert size={15} aria-hidden /> The reports disagree about {list(disagreements(item))}. Neither is treated as false.
    </p>
  );
  const problem = error && (
    <div role="status">
      <p className="err">{error}</p>
      <button type="button" className="btn" onClick={retry}>
        Try again
      </button>
    </div>
  );
  if (isUnreadable(incident)) {
    const errors = detail?.validations.flatMap((result) => result.hard_errors) ?? [];
    return (
      <>
        <p>The report could not be read, so it was not used. Its type, place and time are not shown here or on the map.</p>
        <ul className="rules">
          {errors.map(({ code, message }, index) => (
            <li key={index}>
              <p>{message}</p>
              <code>{code}</code>
            </li>
          ))}
        </ul>
        {problem}
      </>
    );
  }
  if (!detail)
    return (
      <>
        {verdict}
        {problem || <p className="soft">Loading the reports…</p>}
      </>
    );
  const reports = firstOnly ? detail.reports.slice(0, 1) : detail.reports;
  const lines = reportLines(reports);
  const differs = lines.some((report) => report.some((line) => line.mark === 'differs'));
  const refused = detail.validations.filter((result) => result.hard_errors.length > 0).length;
  return (
    <>
      {verdict}
      <ol className="reports">
        {reports.map((report, index) => {
          const { lat, lon } = report.location;
          const warnings = detail.validations.find((result) => result.event_id === report.event_id)?.soft_warnings ?? [];
          return (
            <li key={report.event_id}>
              <h4>
                <span>
                  {reports.length > 1 && `${index + 1}. `}
                  {report.source_id}
                </span>
                <time dateTime={report.simulated_time}>{clockTime(report.simulated_time)}</time>
              </h4>
              <dl className="facts-list">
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
                    {lat.toFixed(3)}, {lon.toFixed(3)}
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
      {firstOnly && <p className="soft">This is the first report. Step 3 shows every report of this incident.</p>}
      {!firstOnly && detail.reports.length === 1 && <p className="soft">One report. No second source confirms it.</p>}
      {!firstOnly && refused > 0 && (
        <p className="soft">{refused === 1 ? '1 more report' : `${refused} more reports`} failed the input checks and {refused === 1 ? 'is' : 'are'} not shown.</p>
      )}
      {differs && <p className="soft">“Differs” marks a fact that the system does not compare, so it caused no hold.</p>}
      <p className="soft">
        {reports.length > 1 && 'Of these reports, the classifier, the traffic model and Laya read the facts of the first one only. '}
        If nobody chose a point, the point is an estimate near the centre of the zone, and the record does not say which.
      </p>
      {problem}
    </>
  );
}
