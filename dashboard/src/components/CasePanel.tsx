import { useEffect, useRef } from 'react';
import { ArrowLeft, Box, CircleAlert, FileText } from 'lucide-react';
import { disagreements, reportsDisagree, type Case } from '../lib/cases';
import { CONFIDENCE_GATE, explainCase, list, ruleText, typeName, unitName } from '../lib/explain';
import { whatNow } from '../lib/now';
import { outcome, words } from '../lib/story';
import { ago, clockTime, distance, duration } from '../lib/time';
import { timelineOf } from '../lib/timeline';
import type { DecisionRecord, OverrideType } from '../types/api';
import { IncidentInspector } from './IncidentInspector';
import { followUnit } from './ops/followUnit';
import { useTravel } from './ops/journeys';
import { INCIDENT_TYPE_LABEL, type OpsSnapshot } from './ops/opsData';
import { More, PriorityBadge, StatusBadge, TypeIcon } from './parts';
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
  const { incident, decision, units } = item;
  const { state, decisions, auditEntries, resources } = snapshot;
  const id = incident.incident_id;
  const heading = useRef<HTMLHeadingElement>(null);
  // Opening a case replaces the list, so keyboard focus must follow it.
  useEffect(() => heading.current?.focus(), [id]);

  const history = decisions.filter((record) => record.incident_id === id && !record.dry_run);
  const audit = auditEntries.filter((entry) => entry.incident_id === id);
  const disagree = reportsDisagree(item);

  return (
    <>
      <header className="side-h">
        <button type="button" className="link" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden /> All incidents
        </button>
        <div className="title-row">
          <TypeIcon type={incident.incident_type} priority={item.priority} />
          <div>
            <h2 ref={heading} tabIndex={-1}>
              {INCIDENT_TYPE_LABEL[incident.incident_type]}, <span className="zone">{incident.zone}</span>
            </h2>
            <p>
              {id} · reported {ago(incident.first_seen_simulated, state?.simulated_time)}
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
            <Report item={item} disagree />
          </More>
        )}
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
              <Assessment policy={item.policy} latest={decision} layaMode={state?.laya_mode} />
            </More>
            <More title="Units compared">
              <UnitsCompared decision={decision} heldIds={units.map((unit) => unit.resource_id)} />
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
        <More title="Progress, step by step">
          <ol className="progress-list">
            {timelineOf(snapshot)
              .filter((event) => event.incidentId === id)
              .map((event, index) => (
                <li key={index}>
                  <b>{event.title}</b>
                  <time dateTime={event.time}>{clockTime(event.time)}</time>
                  <small>{event.detail}</small>
                </li>
              ))}
          </ol>
        </More>
        {!disagree && (
          <More title="The report">
            <Report item={item} />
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

const SEND: Partial<Record<Case['status'], string>> = {
  held: 'Approve and send a unit',
  no_dispatch: 'Send a unit anyway',
};

function NowBox({ item, snapshot, onOverride, onCloseIncident, onFollow }: CasePanelProps) {
  const { status, movement, decision, incident } = item;
  const closing = snapshot.auditEntries.find(
    (entry) => entry.incident_id === incident.incident_id && entry.action === 'INCIDENT_RESOLVED',
  );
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
  DISMISS_INCIDENT: 'Closed the case without dispatch',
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
function Assessment({ policy, latest, layaMode }: { policy: DecisionRecord | null; latest: DecisionRecord; layaMode?: string }) {
  const { override } = latest;
  return (
    <>
      {policy?.state === 'REJECTED_INPUT' && (
        <p>The input checks rejected this report, so the classifier, Laya and the confidence scores did not run.</p>
      )}
      {policy && policy.state !== 'REJECTED_INPUT' && (
        <>
          <ThreeVoices decision={policy} layaMode={layaMode} />
          <Confidence decision={policy} />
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

function Report({ item, disagree = false }: { item: Case; disagree?: boolean }) {
  const { incident } = item;
  return (
    <>
      {disagree && (
        <p className="verdict">
          <CircleAlert size={15} aria-hidden /> The reports disagree about {list(disagreements(item))}. Neither is treated as false.
        </p>
      )}
      <dl className="facts-list">
        <div>
          <dt>Reports received</dt>
          <dd>{incident.report_count}</dd>
        </div>
        <div>
          <dt>Reported severity</dt>
          <dd>{incident.severity_hint ? words(incident.severity_hint) : 'Not given'}</dd>
        </div>
        {/* The incident record says "valid" also when the checks raised a warning, so only a failure is shown. */}
        {incident.validation_status === 'hard_rejected' && (
          <div>
            <dt>Input checks</dt>
            <dd>Failed, so the report was not used</dd>
          </div>
        )}
        <div>
          <dt>Place on the map</dt>
          <dd>
            {incident.lat != null && incident.lon != null ? (
              <>
                {incident.lat.toFixed(3)}, {incident.lon.toFixed(3)}
                <small>If nobody chose a point, this is an estimate near the centre of the zone. The record does not say which.</small>
              </>
            ) : (
              'Not given. The map shows an estimate in the zone.'
            )}
          </dd>
        </div>
        <div>
          <dt>Sources</dt>
          <dd>{incident.source_ids.join(', ')}</dd>
        </div>
        <div>
          <dt>Note</dt>
          <dd>{incident.notes || 'None'}</dd>
        </div>
      </dl>
      {incident.report_count > 1 && (
        <p className="soft">The backend keeps the number of reports and their sources, not the text of each one.</p>
      )}
    </>
  );
}
