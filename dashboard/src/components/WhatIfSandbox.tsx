import type React from 'react';
import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CircleHelp,
  Cpu,
  GitBranch,
  LoaderCircle,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { api } from '../services/api';
import { currentDecisions } from '../lib/decisions';
import type {
  DecisionRecord,
  Resource,
  ResourceType,
  WhatIfResult,
  WhatIfScenario,
} from '../types/api';

interface WhatIfSandboxProps {
  latestDecision: DecisionRecord | null;
  decisions: DecisionRecord[];
  resources: Resource[];
}

const RESOURCE_TYPES: Array<{ type: ResourceType; label: string }> = [
  { type: 'ambulance', label: 'Ambulance' },
  { type: 'fire_truck', label: 'Fire truck' },
  { type: 'police_unit', label: 'Police unit' },
  { type: 'flood_response_unit', label: 'Flood response' },
  { type: 'traffic_management_unit', label: 'Traffic unit' },
];

const SCENARIOS: Array<{
  id: WhatIfScenario;
  title: string;
  summary: string;
  changes: string;
  observe: string;
  enabled: boolean;
}> = [
  {
    id: 'remove_one_ambulance',
    title: 'Remove one ambulance',
    summary: 'Test resource scarcity against the current decidable incident.',
    changes: 'One ambulance is removed from the sandbox allocation pool.',
    observe: 'Allocation, contention, and whether policy holds the decision.',
    enabled: true,
  },
  {
    id: 'second_emergency',
    title: 'Second emergency',
    summary: 'Introduce a simultaneous emergency inside the isolated fork.',
    changes: 'The sandbox creates a secondary emergency for evaluation.',
    observe: 'Resource contention, selected response, and human review state.',
    enabled: true,
  },
  {
    id: 'close_road',
    title: 'Close a road',
    summary: 'Reserved by the API; this scenario currently has no effect.',
    changes: 'No sandbox state changes are implemented for this option.',
    observe: 'Not runnable until the backend scenario is implemented.',
    enabled: false,
  },
];

function Flag({ label, value, expected }: { label: string; value: boolean | null; expected: boolean }) {
  const text = value === null ? 'Awaiting run result' : value ? 'Yes' : 'No';
  const tone = value === null ? 'neutral' : value === expected ? 'good' : 'bad';
  return <div className={`sandbox-flag ${tone}`}><span>{label}</span><strong>{text}</strong></div>;
}

function decisionLabel(decision: DecisionRecord | null | undefined): string {
  if (!decision) return 'No matching baseline decision';
  return decision.state.replaceAll('_', ' ');
}

export const WhatIfSandbox: React.FC<WhatIfSandboxProps> = ({ latestDecision, decisions, resources }) => {
  const [scenario, setScenario] = useState<WhatIfScenario>('remove_one_ambulance');
  const [isRunning, setIsRunning] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [result, setResult] = useState<WhatIfResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verifyState, setVerifyState] = useState<'ok' | 'expired' | 'error' | null>(null);
  const [baselineResources, setBaselineResources] = useState<Resource[] | null>(null);
  const [baselineDecisions, setBaselineDecisions] = useState<DecisionRecord[] | null>(null);

  const baselineDecision = useMemo(() => {
    if (!result) return latestDecision;
    return currentDecisions(baselineDecisions ?? []).find((item) => item.incident_id === result.decision.incident_id) ?? null;
  }, [baselineDecisions, latestDecision, result]);

  const handleRunWhatIf = async () => {
    setIsRunning(true);
    setErrorMsg(null);
    setVerifyState(null);
    setResult(null);
    setBaselineResources([...resources]);
    setBaselineDecisions([...decisions]);
    try {
      const response = await api.runWhatIf(scenario);
      setResult(response);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsRunning(false);
    }
  };

  const handleVerifyStored = async () => {
    if (!result || isVerifying) return;
    setIsVerifying(true);
    setErrorMsg(null);
    try {
      const fresh = await api.getWhatIfResult(result.sandbox_id);
      setResult(fresh);
      setVerifyState('ok');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const isNotFound = /\[404\]/.test(msg);
      setVerifyState(isNotFound ? 'expired' : 'error');
      if (!isNotFound) setErrorMsg(msg);
    } finally {
      setIsVerifying(false);
    }
  };

  const clearResult = () => {
    setResult(null);
    setBaselineResources(null);
    setBaselineDecisions(null);
    setVerifyState(null);
    setErrorMsg(null);
  };

  const resourceById = new Map((baselineResources ?? []).map((resource) => [resource.resource_id, resource]));
  const simulatedAvailableIds = new Set(result?.decision.available_resource_ids ?? []);
  const simulatedAssignedIds = new Set(result?.decision.assigned_resource_ids ?? []);

  const baselineCounts = (type: ResourceType) => {
    const units = (baselineResources ?? []).filter((resource) => resource.type === type);
    return {
      total: units.length,
      available: units.filter((resource) => resource.status === 'available').length,
      deployed: units.filter((resource) => resource.status === 'assigned' || resource.status === 'busy').length,
    };
  };
  const scenarioCount = (ids: Set<string>, type: ResourceType) => {
    const knownPool = baselineResources?.some((resource) => resource.type === type) ?? false;
    if (!knownPool) return 'N/A';
    if (ids.size === 0) return '0';
    if ([...ids].some((id) => !resourceById.has(id))) return 'N/A';
    return String([...ids].filter((id) => resourceById.get(id)?.type === type).length);
  };

  const baselineAvailableIds = new Set((baselineResources ?? []).filter((resource) => resource.status === 'available').map((resource) => resource.resource_id));
  const noLongerAvailable = baselineResources ? [...baselineAvailableIds].filter((id) => !simulatedAvailableIds.has(id)).length : null;

  const activeScenario = SCENARIOS.find((item) => item.id === scenario);
  const resultScenario = result ? SCENARIOS.find((item) => item.id === result.scenario) : undefined;
  const safetyMismatch = result && (!result.dry_run || result.audit_written || result.live_state_mutated);
  const reviewRequired = result?.decision.state === 'HOLD_FOR_HUMAN' || result?.decision.state === 'CONTENTION_ESCALATION';

  return (
    <main className="whatif-page">
      <header className="whatif-header">
        <div className="whatif-title">
          <span className="whatif-title-icon"><Cpu size={20} /></span>
          <div><span className="whatif-kicker">CONTROLLED EXPERIMENTATION</span><h1>Counterfactual What-If Sandbox</h1><p>Test alternative emergency scenarios without changing live city operations.</p></div>
        </div>
        <div className="sandbox-isolation-label"><ShieldCheck size={16} /> SIMULATION ONLY — LIVE OPERATIONS UNAFFECTED</div>
      </header>

      <details className="sandbox-safety-details">
        <summary>Show simulation safeguards</summary>
        <section className="sandbox-safety-grid" aria-label="Sandbox isolation status">
          <Flag label="Dry run active" value={result ? result.dry_run : null} expected />
          <Flag label="Audit written" value={result ? result.audit_written : null} expected={false} />
          <Flag label="Live state mutated" value={result ? result.live_state_mutated : null} expected={false} />
        </section>
      </details>

      {errorMsg && <div className="sandbox-error" role="alert"><AlertTriangle size={17} /><div><strong>Sandbox request failed</strong><p>{errorMsg}</p></div></div>}
      {safetyMismatch && <div className="sandbox-error" role="alert"><AlertTriangle size={17} /><div><strong>Isolation flags need review</strong><p>The returned result does not match the expected sandbox isolation flags. No additional operation was started.</p></div></div>}

      <section className="sandbox-section scenario-section">
        <div className="sandbox-section-heading"><div><span className="whatif-kicker">STAGE 1</span><h2>Choose a scenario</h2></div><p>Select a supported test. Live city operations remain unchanged.</p></div>
        <div className="scenario-grid">
          {SCENARIOS.map((item) => <article key={item.id} className={`scenario-option ${!item.enabled ? 'reserved' : ''}`}>
            <button type="button" disabled={!item.enabled || isRunning} aria-pressed={scenario === item.id} onClick={() => setScenario(item.id)} className={`scenario-card ${scenario === item.id ? 'selected' : ''}`}>
              <span className="scenario-card-top"><span className="scenario-radio" />{!item.enabled && <span className="scenario-reserved-tag">Reserved</span>}</span>
              <strong>{item.title}</strong><span className="scenario-summary">{item.summary}</span>
            </button>
            <details className="scenario-details"><summary>What this scenario tests</summary><span><b>Change:</b> {item.changes}</span><span><b>Observe:</b> {item.observe}</span></details>
          </article>)}
        </div>
        <div className="sandbox-run-row">
          <div><strong>{isRunning ? `Evaluating: ${activeScenario?.title ?? scenario}` : activeScenario?.title ?? 'Scenario selected'}</strong><span>{isRunning ? 'The isolated run is in progress. Repeated submissions are disabled.' : 'Results use the backend response and the live resource snapshot captured at execution.'}</span></div>
          <button type="button" className="sandbox-primary-button" disabled={isRunning} onClick={handleRunWhatIf}>{isRunning ? <LoaderCircle className="spinning" size={17} /> : <GitBranch size={17} />}{isRunning ? 'Running scenario…' : 'Stage 2 · Run simulation'}</button>
        </div>
        {isRunning && <div className="sandbox-loading" role="status"><LoaderCircle className="spinning" size={18} /><span>Evaluating {activeScenario?.title ?? scenario} in an isolated dry run…</span></div>}
      </section>

      {result ? <section className="sandbox-section sandbox-results" aria-live="polite">
        <div className="sandbox-section-heading results-heading"><div><span className="whatif-kicker">STAGE 3</span><h2>Simulation results</h2><p>Sandbox {result.sandbox_id} · {resultScenario?.title ?? result.scenario}</p></div>
          <div className="sandbox-result-actions"><button type="button" className="sandbox-secondary-button" disabled={isVerifying} onClick={handleVerifyStored}>{isVerifying ? <LoaderCircle className="spinning" size={15} /> : <ShieldCheck size={15} />}{isVerifying ? 'Verifying…' : 'Verify stored result'}</button><button type="button" className="sandbox-secondary-button" onClick={clearResult}><RotateCcw size={15} />Clear results</button></div>
        </div>
        {verifyState === 'ok' && <p className="sandbox-feedback success"><CheckCircle2 size={15} />Stored result re-fetched from the sandbox endpoint.</p>}
        {verifyState === 'expired' && <p className="sandbox-feedback warning"><CircleHelp size={15} />The stored result is no longer available.</p>}
        {verifyState === 'error' && <p className="sandbox-feedback warning"><AlertTriangle size={15} />Could not verify the stored result.</p>}

        <div className="decision-compare-grid">
          <DecisionSummary title="Baseline decision" decision={baselineDecision} tone="baseline" />
          <DecisionSummary title="Counterfactual decision" decision={result.decision} tone="scenario" />
        </div>

        <div className="sandbox-simple-result-grid">
          <article><span>Resources affected</span><strong>{noLongerAvailable == null ? 'Not available' : noLongerAvailable}</strong><small>{noLongerAvailable == null ? 'Baseline resource snapshot is missing.' : 'Baseline-available units absent from the scenario response.'}</small></article>
          <article><span>Response performance</span><strong>Not returned</strong><small>This run does not include response-time or performance-change metrics.</small></article>
          <article><span>System recommendation</span><strong>{result.decision.laya?.recommended_resource_type?.replaceAll('_', ' ') ?? (result.decision.recommended_resources.map((item) => item.replaceAll('_', ' ')).join(', ') || 'No recommendation recorded')}</strong><small>Recorded outcome: {result.decision.state.replaceAll('_', ' ').toLowerCase()}</small></article>
        </div>

        {result.decision.reasons.length > 0 && <section className="sandbox-reasons"><div className="sandbox-section-heading"><h3>Why the system chose this response</h3></div><ul>{result.decision.reasons.map((reason, index) => <li key={`${index}-${reason}`}>{reason}</li>)}</ul></section>}
        <details className="sandbox-advanced-details"><summary>Advanced Technical Details</summary>
        <div className="sandbox-section-heading resource-heading"><div><span className="whatif-kicker">RESOURCE IMPACT</span><h3>Availability and allocation</h3></div><p>Scenario availability uses returned resource IDs. The API does not return a full counterfactual fleet inventory, so scenario totals are unavailable.</p></div>
        <div className="resource-compare-table-wrap"><table className="resource-compare-table"><thead><tr><th>Resource</th><th>Baseline total</th><th>Baseline available</th><th>Baseline deployed</th><th>Scenario total</th><th>Scenario available</th><th>Scenario assigned</th></tr></thead><tbody>
          {RESOURCE_TYPES.map(({ type, label }) => { const base = baselineCounts(type); const remaining = scenarioCount(simulatedAvailableIds, type); const assigned = scenarioCount(simulatedAssignedIds, type); const pct = base.total ? Math.round(base.available / base.total * 100) : 0; return <tr key={type}><th scope="row">{label}</th><td>{baselineResources ? base.total : 'N/A'}</td><td>{baselineResources ? `${base.available} (${pct}%)` : 'N/A'}</td><td>{baselineResources ? base.deployed : 'N/A'}</td><td>N/A</td><td>{remaining}</td><td>{assigned}</td></tr>; })}
        </tbody></table></div>

        <div className="sandbox-section-heading analysis-heading"><div><span className="whatif-kicker">TECHNICAL EVIDENCE</span><h3>How the scenario was evaluated</h3></div></div>
        <div className="sandbox-analysis-grid">
          <div className="sandbox-analysis-card"><span>Scenario incident</span><strong>{result.decision.incident_id}</strong><p>{baselineDecision ? 'A baseline decision exists for this incident.' : 'No matching baseline decision was recorded at run time.'}</p></div>
          <div className="sandbox-analysis-card"><span>Independent ML signals</span><strong>{result.decision.signals?.severity?.prediction ?? 'Unavailable'}</strong><p>Severity confidence {result.decision.signals?.severity?.confidence != null ? `${(result.decision.signals.severity.confidence * 100).toFixed(1)}%` : 'N/A'} · traffic delta {result.decision.signals?.traffic?.predicted_congestion_delta != null ? `${result.decision.signals.traffic.predicted_congestion_delta.toFixed(1)}%` : 'N/A'} · data quality score {result.decision.signals?.data_quality?.data_quality_score != null ? result.decision.signals.data_quality.data_quality_score.toFixed(2) : 'N/A'}</p></div>
          <div className="sandbox-analysis-card ai"><span>LAYA proposal</span><strong>{result.decision.laya?.suggested_priority ?? 'Unavailable'}</strong><p>{result.decision.laya?.recommended_resource_type?.replaceAll('_', ' ') ?? 'No resource recommendation recorded'} · {result.decision.laya?.status ?? 'No model status'}</p></div>
          <div className="sandbox-analysis-card policy"><span>Deterministic policy · final authority</span><strong>{result.decision.priority} · {result.decision.state.replaceAll('_', ' ')}</strong><p>Policy {result.decision.policy_id} v{result.decision.policy_version} · guardrail {result.decision.laya ? result.decision.laya.guardrail_applied ? 'applied' : 'not applied' : 'N/A'}</p></div>
          <div className={`sandbox-analysis-card ${reviewRequired ? 'review' : ''}`}><span>Human review</span><strong>{reviewRequired ? 'Required / escalated' : result.decision.state === 'AUTO_APPROVED' || result.decision.state === 'OVERRIDE_ACTIVE' ? 'Not required by recorded state' : 'Not exposed by this state'}</strong><p>Final state: {result.decision.state.replaceAll('_', ' ')}</p></div>
          <div className="sandbox-analysis-card"><span>Decision confidence</span><strong>{result.decision.overall_confidence != null ? `${(result.decision.overall_confidence * 100).toFixed(1)}%` : 'N/A'}</strong><p>Recorded counterfactual confidence; no performance gain is inferred.</p></div>
        </div>
        </details>
      </section> : <section className="sandbox-empty"><Sparkles size={23} /><div><strong>Run a scenario to inspect its outcome</strong><p>Baseline resource state is captured when you start a run; the counterfactual result appears here when returned.</p></div></section>}
    </main>
  );
};

function DecisionSummary({ title, decision, tone }: { title: string; decision: DecisionRecord | null | undefined; tone: 'baseline' | 'scenario' }) {
  return <article className={`decision-summary-card ${tone}`}>
    <div className="decision-summary-header"><h3>{title}</h3><span>{decision ? decisionLabel(decision) : 'Unavailable'}</span></div>
    {decision ? <dl>
      <div><dt>Priority</dt><dd>{decision.priority}</dd></div>
      <div><dt>AI suggestion</dt><dd>{decision.laya?.suggested_priority ?? 'Not available'}</dd></div>
      <div><dt>Recommended response</dt><dd>{decision.laya?.recommended_resource_type?.replaceAll('_', ' ') ?? (decision.recommended_resources.map((item) => item.replaceAll('_', ' ')).join(', ') || 'None recorded')}</dd></div>
      <div><dt>Confidence</dt><dd>{decision.overall_confidence != null ? `${(decision.overall_confidence * 100).toFixed(1)}%` : 'Not available'}</dd></div>
    </dl> : <p className="decision-summary-unavailable">There is no recorded baseline decision for the simulated incident.</p>}
    {decision && <details className="decision-summary-more"><summary>More decision details</summary><dl><div><dt>Incident</dt><dd>{decision.incident_id}</dd></div><div><dt>Assigned resources</dt><dd>{decision.assigned_resource_ids.join(', ') || 'None recorded'}</dd></div><div><dt>Final state</dt><dd>{decision.state.replaceAll('_', ' ')}</dd></div></dl></details>}
  </article>;
}
