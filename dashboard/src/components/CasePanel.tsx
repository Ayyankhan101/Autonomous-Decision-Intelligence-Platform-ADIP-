import { useEffect, useRef } from 'react';
import { ArrowLeft, Box, CircleAlert, FileText } from 'lucide-react';
import { useIncidentDetail, type LoadedDetail } from '../hooks/useIncidentDetail';
import { assessedRecord, comparisonRecord, disagreements, reportsDisagree, type Case } from '../lib/cases';
import { CONFIDENCE_GATE, explainCase, list, ruleText, typeName, unitName } from '../lib/explain';
import { whatNow } from '../lib/now';
import { isUnreadable, reportLines, reportedAt, warningText } from '../lib/reports';
import { MODELS_READ, progressSummary, stagesOf } from '../lib/stages';
import { outcome, words } from '../lib/story';
import { clockTime, distance, duration } from '../lib/time';
import type { AuditEntry, DecisionRecord, OverrideType } from '../types/api';
import { DecisionStages } from './DecisionStages';
import { IncidentInspector } from './IncidentInspector';
import { followUnit } from './ops/followUnit';
import { useTravel } from './ops/journeys';
import type { OpsSnapshot } from './ops/opsData';
import { CaseName, More, PriorityBadge, StatusBadge, TypeIcon } from './parts';
import { unitReviewView } from './unitReview';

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
              <dl className="explain">
                {explainCase(item, state?.laya_mode).map(({ question, answer }) => (
                  <div key={question}>
                    <dt>{question}</dt>
                    <dd>{answer}</dd>
                  </div>
                ))}
              </dl>
            </More>
            <More title="AI assessment and policy decision">
              <Assessment policy={item.policy} assessed={assessedRecord(item)} latest={decision} layaMode={state?.laya_mode} />
            </More>
            <More title="Units compared">
              <UnitsCompared decision={comparisonRecord(item) ?? decision} heldIds={units.map((unit) => unit.resource_id)} />
            </More>
            <More title="Policy rules that applied">
              <ul className="rules">
                {decision.matched_rules.map((rule) => (
                  <li key={rule}>
                    <p>{ruleText(rule)}</p>
                    <code>{rule}</code>
                  </li>
                ))}
              </ul>
              <p className="soft">
                Policy version {decision.policy_version}. The record lists the rules that applied. It does not list the
                checks that passed.
              </p>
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

/** A replay can use the id of an older incident again, but never the id of its decisions. */
const auditOf = ({ incident, history }: Case, entries: AuditEntry[]) =>
  entries.filter(
    (entry) =>
      entry.incident_id === incident.incident_id &&
      (!entry.decision_id || history.some((record) => record.decision_id === entry.decision_id)),
  );

const SEND: Partial<Record<Case['status'], string>> = {
  held: 'Approve and send a unit',
  no_dispatch: 'Send a unit anyway',
};

function NowBox({ item, snapshot, onOverride, onCloseIncident, onFollow }: CasePanelProps) {
  const { status, movement, decision } = item;
  const closing = auditOf(item, snapshot.auditEntries).find((entry) => entry.action === 'INCIDENT_RESOLVED');
  const now = whatNow(item, snapshot.state, closing);
  const waiting = status === 'held' || status === 'shortage' || status === 'no_unit' || status === 'no_dispatch';
  const responding = status === 'assigned' || status === 'travelling' || status === 'on_scene' || status === 'stuck';
  // Approving again adds a unit to the ones that are already reserved, so it is not offered here.
  const canSend = waiting && item.units.length === 0;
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
          <button type="button" className={'btn' + (status === 'no_dispatch' ? '' : ' primary')} onClick={() => onOverride('ASSIGN_RESOURCES')}>
            {SEND[status] ?? 'Try to send a unit'}
          </button>
        )}
        {(waiting || status === 'rejected') && decision && (
          <button type="button" className={'btn' + (status === 'rejected' ? ' primary' : '')} onClick={() => onOverride('DISMISS_INCIDENT')}>
            {status === 'held' ? 'Reject and close' : 'Close without dispatch'}
          </button>
        )}
        {responding && (
          <button type="button" className={'btn' + (status === 'on_scene' || status === 'stuck' ? ' primary' : '')} onClick={onCloseIncident}>
            Close incident
          </button>
        )}
        {(status === 'travelling' || status === 'on_scene') && onFollow && (
          <button type="button" className="btn" onClick={follow}>
            <Box size={15} aria-hidden /> Follow in 3D
          </button>
        )}
        {decision && status !== 'closed' && status !== 'rejected' && (
          <button type="button" className="btn" onClick={() => onOverride('CHANGE_PRIORITY')}>
            Change decision
          </button>
        )}
      </div>
    </section>
  );
}

const DID: Record<OverrideType, string> = {
  CHANGE_PRIORITY: 'Changed the priority',
  ASSIGN_RESOURCES: 'Approved a response',
  DISMISS_INCIDENT: 'Dismissed the case',
  ESCALATE_TO_HUMAN: 'Passed the case to another person',
  MARK_DATA_UNTRUSTED: 'Marked the data as untrusted',
  OVERRIDE_AUTOMATION_HOLD: 'Lifted the hold. This does not send a unit',
};

function PeopleSteps({ history, audit }: { history: DecisionRecord[]; audit: OpsSnapshot['auditEntries'] }) {
  const steps = [
    ...history.flatMap(({ decision_id, override }) =>
      override ? [{ key: decision_id, what: DID[override.override_type], who: override.operator_id, why: override.reason, at: override.timestamp }] : [],
    ),
    ...audit
      .filter((entry) => entry.action === 'INCIDENT_RESOLVED')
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

/**
 * The classifier, Laya and policy each keep their own words, so they are read from the record that
 * policy wrote. A signed override is a separate voice: its record copies theirs and changes the outcome.
 */
function Assessment({
  policy,
  assessed,
  latest,
  layaMode,
}: {
  policy: DecisionRecord | null;
  /** The newest record with answers of the models. */
  assessed: DecisionRecord | null;
  latest: DecisionRecord;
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
              <b>{DID[override.override_type]}</b>, {words(latest.priority)} priority.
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
          <b>{outcome[decision.state]}</b>, {words(decision.priority)} priority.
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

function UnitsCompared({ decision, heldIds }: { decision: DecisionRecord; heldIds: string[] }) {
  const view = unitReviewView(decision);
  if (view.note) return <p className="soft">{view.note}</p>;
  const timed = view.units.some((unit) => unit.estimated_travel_s != null);
  return (
    <>
      {view.basis && <p className="soft">{view.basis}</p>}
      {view.substitution && <p className="soft">{view.substitution}</p>}
      <div className="scroll-x" tabIndex={0} role="region" aria-label="Units compared">
        <table>
          <thead>
            <tr>
              <th scope="col">Unit</th>
              {timed && <th scope="col">By road</th>}
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {view.units.map((unit) => (
              <tr key={unit.resource_id} className={unit.selected ? 'picked' : undefined}>
                <th scope="row">
                  {unit.resource_id.toUpperCase()}
                  <small className="zone">{unit.zone}</small>
                </th>
                {timed && <td>{unit.estimated_travel_s == null ? 'No estimate' : duration(unit.estimated_travel_s)}</td>}
                <td>
                  {unit.reason}
                  {unit.selected && !heldIds.includes(unit.resource_id) && <small>No longer held for this case.</small>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {view.shortages.map((text) => (
        <p key={text} className="err">
          {text}
        </p>
      ))}
    </>
  );
}

/** Every accepted report with the lines that differ, so a person can compare them before deciding. */
function Reports({ item, loaded, disagree }: { item: Case; loaded: LoadedDetail; disagree: boolean }) {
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
  const lines = reportLines(detail.reports);
  const differs = lines.some((report) => report.some((line) => line.mark === 'differs'));
  const refused = detail.validations.filter((result) => result.hard_errors.length > 0).length;
  return (
    <>
      {verdict}
      <ol className="reports">
        {detail.reports.map((report, index) => {
          const { lat, lon } = report.location;
          const warnings = detail.validations.find((result) => result.event_id === report.event_id)?.soft_warnings ?? [];
          return (
            <li key={report.event_id}>
              <h4>
                <span>
                  {detail.reports.length > 1 && `${index + 1}. `}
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
      {detail.reports.length === 1 && <p className="soft">One report. No second source confirms it.</p>}
      {refused > 0 && (
        <p className="soft">{refused === 1 ? '1 more report' : `${refused} more reports`} failed the input checks and {refused === 1 ? 'is' : 'are'} not shown.</p>
      )}
      {differs && <p className="soft">“Differs” marks a fact that the system does not compare, so it caused no hold.</p>}
      <p className="soft">
        {detail.reports.length > 1 && 'Of these reports, the classifier, the traffic model and Laya read the facts of the first one only. '}
        If nobody chose a point, the point is an estimate near the centre of the zone, and the record does not say which.
      </p>
      {problem}
    </>
  );
}
