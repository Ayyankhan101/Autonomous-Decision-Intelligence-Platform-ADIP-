import { Activity, ArrowDownRight, ClipboardList, MapPin, ShieldCheck, Truck } from 'lucide-react';
import { decisionReasons, previewDecision, reportTime, stateLabels, timestamp, words, type CivicDecision, type CivicTab, type DispatchPlan, type Scenario } from './replay';

const resourceLabel = (record: CivicDecision) => (record.recommended_resources.length ? record.recommended_resources.map(words).join(', ') : 'None');
const score = (value: number | null | undefined) => value == null ? 'Unavailable' : value.toFixed(2);

export function Status({ decision }: { decision: CivicDecision }) {
  return <span className="civic-chip" data-tone={decision.state === 'AUTO_APPROVED' ? 'mint' : 'coral'}>{stateLabels[decision.state]}</span>;
}

function DecisionDetails({ decision, fleet }: { decision: CivicDecision; fleet: Scenario['fleet'] }) {
  return <>
    <div className="civic-decision-line"><div><small>Final priority</small><strong>{decision.priority}</strong></div><Status decision={decision} /></div>
    <ul className="civic-reasons">{decisionReasons(decision, fleet).map((reason) => <li key={reason}>{reason}</li>)}</ul>
  </>;
}

export function Proposal({ decision }: { decision: CivicDecision }) {
  const { laya } = decision;
  return <div className="civic-inset civic-proposal">
    <p className="civic-label">Mock Laya proposal</p>
    {laya?.status === 'ok' ? <><strong>{laya.suggested_priority} · {laya.suggested_needs_human_review ? 'Review requested' : 'Proceed'}</strong><p>{laya.recommended_resource_type ? words(laya.recommended_resource_type) : 'No unit type'} recommended</p></> : <p>Proposal unavailable.</p>}
  </div>;
}

interface InspectorProps {
  tab: CivicTab;
  scenario: Scenario;
  plan: DispatchPlan;
  reached: number;
  elapsed: number;
  selected: number;
  onSelect: (index: number) => void;
  onTab: (tab: CivicTab) => void;
  onPreview: () => void;
}

export function Inspector({ tab, scenario, plan, reached, elapsed, selected, onSelect, onTab, onPreview }: InspectorProps) {
  const { decision, reports, fleet } = scenario;
  const report = reports[selected];
  const seen = reports.filter((_, index) => elapsed >= reportTime(index));
  const guardrail = reached >= 4;
  const dispatched = reached >= 5 && Boolean(plan.route);
  const dispatchKnown = reached >= 5 || (guardrail && !plan.unit);
  const titles: Record<CivicTab, string> = { Simulation: 'Decision inspector', 'Incident map': 'Report queue', Priority: 'Priority & guardrails', Resources: 'Unit eligibility', Dispatch: 'Dispatch & arrival' };
  const icon = { Simulation: ShieldCheck, 'Incident map': ClipboardList, Priority: Activity, Resources: Truck, Dispatch: ArrowDownRight }[tab];
  const Icon = icon;

  return <section className="civic-panel civic-inspector" aria-labelledby="civic-inspector-heading">
    <header className="civic-panel-head">
      <div><h2 id="civic-inspector-heading"><Icon /> {titles[tab]}</h2><p>{scenario.title} · {scenario.place}</p></div>
    </header>
    <div className="civic-inspector-body">
      {tab === 'Simulation' && <>
        <div className="civic-inset civic-report-summary">
          <small className="civic-label">Incident</small><strong>{seen.length ? scenario.title : 'Awaiting report'}</strong>
          <p>{seen.length ? reports[0].note : 'Play the simulation or step to receive the first seeded report.'}</p>
          {seen.length > 0 && <button className="civic-text-button" onClick={() => onTab('Incident map')}>Inspect {seen.length} {seen.length === 1 ? 'report' : 'reports'} <ArrowDownRight size={15} /></button>}
        </div>
        <section className="civic-decision" aria-label="Guardrail decision">
          <p className="civic-label"><ShieldCheck size={15} /> Deterministic guardrail</p>
          {guardrail ? <DecisionDetails decision={decision} fleet={fleet} /> : <p className="civic-pending">Waiting for {reached >= 3 ? 'the policy check' : 'validation and scoring'}.</p>}
        </section>
        <div className="civic-inset civic-dispatch-overview"><div><p className="civic-label">Response unit</p><strong>{reached === 6 ? `${plan.unit?.resource_id} arrived` : dispatched ? `${plan.unit?.resource_id} en route` : guardrail && !plan.unit ? 'Dispatch blocked' : 'Awaiting dispatch'}</strong></div><Truck size={21} /></div>
      </>}

      {tab === 'Incident map' && <>
        {seen.length ? <div className="civic-report-list">{seen.map((item, index) => <button key={item.id} type="button" aria-pressed={index === selected} onClick={() => onSelect(index)}><MapPin size={17} /><span><strong>Report {index + 1} · {item.source}</strong><small>{timestamp(item.time)} · {words(item.zone)} zone</small></span></button>)}</div> : <p className="civic-pending">No reports have arrived. Play or step to receive a report.</p>}
        {report && seen.length > selected && <div className="civic-inset">
          <p className="civic-label">Selected evidence</p><p>{report.note}</p>
          <dl className="civic-facts"><div><dt>Validation</dt><dd>{reached >= 1 ? words(report.validation) : 'Pending'}</dd></div><div><dt>Location</dt><dd>{report.lat.toFixed(4)}, {report.lon.toFixed(4)}</dd></div>{reached >= 2 && <div><dt>Source trust</dt><dd>{score(decision.trust?.source_scores[report.source])}</dd></div>}</dl>
        </div>}
        {reached >= 1 && decision.signals.data_quality.reasons.includes('conflicting_location') &&
          <p className="civic-notice">Location conflict · The reports name different zones for the same incident.</p>}
      </>}

      {tab === 'Priority' && <>
        {reached >= 2 ? <dl className="civic-facts civic-scores">
          <div><dt>Severity signal</dt><dd>{decision.signals.severity.prediction ?? 'Unavailable'}</dd></div>
          <div><dt>Traffic impact Δ</dt><dd>{score(decision.signals.traffic.predicted_congestion_delta)}</dd></div>
          <div><dt>Data anomaly</dt><dd>{decision.signals.data_quality.anomaly ? 'Flagged' : 'Clear'}</dd></div>
          <div><dt>Mean source trust</dt><dd>{score(decision.trust?.mean_veracity)}</dd></div>
          <div><dt>Situational anomaly</dt><dd>{decision.signals.situational_anomaly ? 'Flagged' : 'Clear'}</dd></div>
          <div><dt>Confidence</dt><dd>{score(decision.overall_confidence)}</dd></div>
        </dl> : <p className="civic-pending">Signals appear at the scoring stage.</p>}
        {reached >= 2 && <p className="civic-note">Scores are captured from predictors trained on repository-generated data.</p>}
        {reached >= 3 && <Proposal decision={decision} />}
        {guardrail && <div className="civic-decision"><p className="civic-label">Deterministic guardrail</p><DecisionDetails decision={decision} fleet={fleet} /><p className="civic-note">Recommended type · {resourceLabel(decision)}</p>
          <details><summary>Policy rules and lineage</summary><ul className="civic-reasons">{decision.matched_rules.map((rule) => <li key={rule}><code>{rule}</code></li>)}</ul>{decision.lineage && <code>{decision.lineage.expression}</code>}</details>
        </div>}
      </>}

      {tab === 'Resources' && <>
        <p className="civic-note">{guardrail ? `Policy · ${words(decision.policy_position ?? 'RESPONSE_TIME')}. Available units of the required type are ranked by zone, then unit ID for this fixture.` : 'Fleet availability at the start of this fixture. Required types appear after the decision.'}</p>
        <table className="civic-table"><caption className="sr-only">Fixture fleet eligibility</caption><thead><tr><th>Unit / type</th><th>Availability</th><th>Allocation</th></tr></thead><tbody>
          {fleet.map((unit) => {
            const matched = decision.recommended_resources.includes(unit.type);
            const assigned = reached >= 5 && decision.assigned_resource_ids.includes(unit.resource_id);
            const allocation = assigned ? 'Selected' : !guardrail ? 'Pending' : !matched ? 'Type excluded' : unit.status !== 'available' ? 'Unavailable' : !plan.unit ? 'Dispatch blocked' : reached >= 5 ? 'Eligible reserve' : 'Eligible';
            return <tr key={unit.resource_id}><th scope="row"><strong>{unit.resource_id}</strong><small>{words(unit.type)} · {words(unit.zone)}</small></th><td>{words(unit.status)}</td><td data-tone={assigned ? 'mint' : undefined}>{allocation}</td></tr>;
          })}
        </tbody></table>
        {reached >= 5 && plan.unit && <p className="civic-note">{plan.unit.resource_id} was first among available {words(plan.unit.type)} units under zone and unit ID ordering.</p>}
        {guardrail && Object.keys(scenario.previews).length > 0 && <button className="civic-button" onClick={onPreview}>Open what-if preview</button>}
      </>}

      {tab === 'Dispatch' && <>
        <div className="civic-inset">
          <p className="civic-label">Unit status</p>
          <strong data-tone={dispatched ? 'mint' : guardrail && !plan.unit ? 'coral' : undefined}>{reached === 6 ? 'Arrived' : dispatched ? 'En route' : guardrail && !plan.unit ? 'Dispatch blocked' : reached >= 5 ? 'Route unavailable' : 'Awaiting allocation'}</strong>
          {guardrail && !plan.unit && <p>{decisionReasons(decision, fleet)[0] ?? stateLabels[decision.state]}</p>}
          {reached >= 5 && plan.unit && !plan.route && <p>The fixture base and destination are disconnected in the bundled road network.</p>}
        </div>
        <dl className="civic-facts">
          <div><dt>Unit</dt><dd>{dispatchKnown ? plan.unit?.resource_id ?? 'None' : 'Pending'}</dd></div>
          <div><dt>Base</dt><dd>{dispatchKnown ? plan.unit?.base ?? 'Unavailable' : 'Pending'}</dd></div>
          <div><dt>Destination</dt><dd>{seen.length ? scenario.place : 'Pending report'}</dd></div>
          <div><dt>Estimated distance</dt><dd>{dispatched ? `${plan.route!.km.toFixed(2)} km` : 'Unavailable'}</dd></div>
          <div><dt>Estimated travel time</dt><dd>{dispatched ? `${plan.route!.minutes.toFixed(1)} min` : 'Unavailable'}</dd></div>
        </dl>
        <p className="civic-note">Objective · Shortest path on the bundled road graph. Endpoints use the nearest road nodes. Travel time assumes 36 km/h. Replay timing is compressed.</p>
      </>}
    </div>
  </section>;
}

export function Preview({ scenario, removed, onChange }: { scenario: Scenario; removed: string[]; onChange: (ids: string[]) => void }) {
  const preview = previewDecision(scenario, removed);
  const candidates = scenario.fleet.filter(({ resource_id }) => Object.hasOwn(scenario.previews, resource_id));
  return <>
    <p className="civic-note">Compare a recorded run with the same report and policy after taking fixture units offline. The committed replay and its audit remain separate.</p>
    <fieldset className="civic-check-options"><legend>Take units offline</legend>
      {candidates.map((unit) => <label key={unit.resource_id}><input type="checkbox" checked={removed.includes(unit.resource_id)} onChange={({ target }) => onChange(target.checked ? [...removed, unit.resource_id] : removed.filter((id) => id !== unit.resource_id))} /> Disable {unit.resource_id} <small>{words(unit.type)}</small></label>)}
    </fieldset>
    <div className="civic-compare">{[{ label: 'Baseline', decision: scenario.decision }, { label: 'Preview', decision: preview }].map(({ label, decision }) =>
      <div className="civic-inset" key={label}><p className="civic-label">{label}</p>{decision ? <><Status decision={decision} /><p>Unit · <strong>{decision.assigned_resource_ids.join(', ') || 'None'}</strong></p><ul className="civic-reasons">{decisionReasons(decision, scenario.fleet, label === 'Preview' ? removed : []).map((reason) => <li key={reason}>{reason}</li>)}</ul></> : <p>This removal combination has no captured result.</p>}</div>
    )}</div>
  </>;
}
