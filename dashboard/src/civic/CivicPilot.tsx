import { useState } from 'react';
import { Activity, ArrowUpRight, MapPin } from 'lucide-react';
import { PeshawarMap } from '../components/PeshawarMap';
import { useDashboardData } from '../hooks/useDashboardData';
import { api } from '../services/api';
import type { AuditVerifyResponse, DecisionState, FeedStatus, IncidentRecord } from '../types/api';
import './civic.css';
import './pilot.css';

const sourceNames = new Map([
  ['feed-open-meteo', 'Open-Meteo'],
  ['feed-gdacs', 'GDACS'],
  ['feed-usgs', 'USGS'],
]);
const originLabels = {
  external_inference: 'Inferred from an external observation',
  recorded: 'Recorded report',
  simulation: 'Simulation',
};
const outcomes: Record<DecisionState, string> = {
  AUTO_APPROVED: 'Approved by policy',
  HOLD_FOR_HUMAN: 'Needs human review',
  REJECTED_INPUT: 'Input rejected',
  CONTENTION_ESCALATION: 'Resource shortage · needs review',
  OVERRIDE_ACTIVE: 'Operator override recorded',
  MODEL_DEGRADED: 'Model unavailable · check the policy record',
};

function timestamp(value?: string | number | null) {
  if (value == null) return 'Unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unavailable' : `${date.toLocaleString(undefined, {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
  })} UTC`;
}

function feedState(feed: FeedStatus, refreshedAt: number | null) {
  if (refreshedAt === null) return 'Last known status';
  if (feed.detail === 'not_configured') return 'Not configured';
  if (!feed.ok) return feed.consecutive_failures ? 'Unavailable' : 'Awaiting first poll';
  if (!feed.last_poll) return 'Last poll time unavailable';
  return refreshedAt - Date.parse(feed.last_poll) > 600_000
    ? 'Stale · no recent successful poll'
    : `${feed.events_last_poll} records on last poll`;
}

function ReportSource({ incident }: { incident: IncidentRecord }) {
  const report = incident.provenance;
  return (
    <section className="civic-inset">
      <h3>First report</h3>
      {report ? <dl className="civic-pilot-fields">
        <div><dt>Origin</dt><dd>{originLabels[report.kind]}</dd></div>
        <div><dt>Source</dt><dd>{sourceNames.get(report.source_id) ?? report.source_id}</dd></div>
        <div><dt>Report ID</dt><dd>{report.report_id}</dd></div>
        {report.kind === 'external_inference' && <>
          <div><dt>Observed</dt><dd>{timestamp(report.observed_at)}</dd></div>
          <div><dt>Retrieved</dt><dd>{timestamp(report.retrieved_at)}</dd></div>
        </>}
      </dl> : <p>Report origin was not recorded.</p>}
    </section>
  );
}

export function CivicPilot() {
  const {
    state, incidents, decisions, resources, auditEntries, feeds, selectedIncident, selectedDecision,
    selectedIncidentId, setSelectedIncidentId, isConnected, lastUpdatedAt, isRefreshing, refresh,
  } = useDashboardData(3000);
  const [auditCheck, setAuditCheck] = useState<AuditVerifyResponse | 'loading' | 'error' | null>(null);
  const selectedAudit = auditEntries.filter(entry => entry.incident_id === selectedIncidentId);
  const ready = isConnected && state !== null;
  const signal = selectedDecision?.signals.severity;
  const mappedIncidents = incidents.filter(incident => incident.lat != null && incident.lon != null);
  const mappedResources = resources.filter(resource => resource.lat != null && resource.lon != null);

  async function verifyAudit() {
    setAuditCheck('loading');
    try {
      setAuditCheck(await api.auditVerify());
    } catch {
      setAuditCheck('error');
    }
  }

  return <div className="civic civic-pilot">
    <a className="civic-skip" href="#civic-pilot-main">Skip to incident review</a>
    <header className="civic-topbar">
      <div className="civic-top-inner">
        <a className="civic-brand" href="/" aria-label="JevCity home"><span><Activity size={23} /></span><div><strong>JevCity</strong><small>COMMAND CENTER</small></div></a>
        <a className="civic-button" href="/dashboard">Return to rehearsal <ArrowUpRight size={15} /></a>
      </div>
    </header>
    <main className="civic-main" id="civic-pilot-main">
      <div className="civic-masthead">
        <div><p className="civic-label">Server workspace · Read only</p><h1>Incident review</h1>
          <p className="civic-subtitle">Trace a report through classification, advice, policy, and the recorded response.</p></div>
        <button className="civic-button" type="button" onClick={refresh} disabled={isRefreshing}>{isRefreshing ? 'Refreshing…' : 'Refresh reports'}</button>
      </div>
      <div className="civic-inset civic-pilot-connection" role="status">
        <strong>{ready ? state.feed_mode === 'live' ? 'Server connected · Live feeds' : 'Server connected · Mock feeds' : state ? 'Server disconnected · Showing last received data' : isConnected ? 'Connecting to the server…' : 'Server data unavailable. Check the connection and access.'}</strong>
        {lastUpdatedAt !== null && <p>Last refreshed {timestamp(lastUpdatedAt)}</p>}
        {state && <p>LayA runtime: {state.laya_mode === 'mock' ? 'Mock advice' : state.laya_mode === 'cache' ? 'Cached advice' : 'Native inference'}</p>}
      </div>
      <div className="civic-workspace civic-pilot-workspace">
          <section className="civic-panel civic-pilot-queue">
            <header className="civic-panel-head"><div><h2>Incident reports</h2><p>Select a report to see its evidence.</p></div></header>
            <div className="civic-pilot-body civic-report-list">
              {incidents.length ? incidents.map(incident => <button type="button" key={incident.incident_id}
                aria-pressed={incident.incident_id === selectedIncidentId}
                onClick={() => setSelectedIncidentId(incident.incident_id)}>
                <MapPin size={17} /><span><strong>{incident.incident_type.replaceAll('_', ' ')} · {incident.zone}</strong>
                  <small>{incident.incident_id}</small></span>
              </button>) : <p>{ready ? 'No incident reports have been received.' : 'No server reports are available.'}</p>}
            </div>
          </section>
        <section className="civic-panel civic-pilot-trace">
          <header className="civic-panel-head"><div><h2>Decision trace</h2><p>{selectedIncident?.incident_id ?? 'Select a report'}</p></div></header>
          {selectedIncident && <div className="civic-pilot-body civic-pilot-stack">
            <ReportSource incident={selectedIncident} />
            <section className="civic-inset"><h3>Severity classification</h3>
              <p>{signal?.prediction ?? 'Unavailable'}{signal?.confidence != null ? ` · ${Math.round(signal.confidence * 100)}% confidence` : ''}</p>
            </section>
            <section className="civic-inset"><h3>LayA advice</h3><p>{selectedDecision?.laya?.suggested_priority ?? 'Unavailable'}</p></section>
            <section className="civic-inset"><h3>Deterministic policy</h3>
              <p>{selectedDecision ? `${outcomes[selectedDecision.state]} · ${selectedDecision.priority} priority` : 'Decision pending'}</p>
              {selectedDecision?.reasons.length ? <ul className="civic-reasons">
                {selectedDecision.reasons.map((reason, index) => <li key={index}>{reason}</li>)}
              </ul> : null}
            </section>
            <section className="civic-inset"><h3>Assigned units</h3>
              <p>{selectedDecision?.assigned_resource_ids.join(', ') || 'No units assigned'}</p>
              <p>Availability and allocation are simulated.</p>
            </section>
            <section className="civic-inset"><h3>Audit records</h3>
              {selectedAudit.length ? <ul className="civic-reasons">{selectedAudit.map(entry => (
                <li key={entry.entry_id}>{entry.action.replaceAll('_', ' ')} · {timestamp(entry.timestamp)} · {entry.entry_id}</li>
              ))}</ul> : <p>No matching audit entries in the current snapshot.</p>}
              <button className="civic-button" type="button" disabled={!ready || auditCheck === 'loading'} onClick={() => void verifyAudit()}>Verify server audit chain</button>
              <div role="status">{auditCheck === 'loading' ? 'Checking audit chain…'
                : auditCheck === 'error' ? 'Audit verification unavailable'
                  : auditCheck ? auditCheck.ok ? `Chain intact · ${auditCheck.entry_count} server entries checked` : 'Audit chain verification failed' : ''}</div>
            </section>
          </div>}
        </section>
        {selectedIncident && <section className="civic-panel civic-pilot-map-panel">
          <header className="civic-panel-head"><div><h2>Incident map</h2><p>Unit positions and availability are simulated.</p></div></header>
          {!ready ? <p className="civic-pilot-body">Map and routing are unavailable while disconnected.</p>
            : selectedIncident.lat == null || selectedIncident.lon == null
              ? <p className="civic-pilot-body">The selected incident has no recorded coordinates.</p>
              : <div className="civic-pilot-map">
                <PeshawarMap incidents={mappedIncidents} decisions={decisions} resources={mappedResources}
                  selectedIncidentId={selectedIncidentId} onSelectIncident={setSelectedIncidentId} />
              </div>}
        </section>}
      </div>
      <section className="civic-panel civic-pilot-feeds">
        <header className="civic-panel-head"><div><h2>External sources</h2><p>Provider status is separate from incident decisions.</p></div></header>
        <div className="civic-pilot-body">
          {ready && state.feed_mode === 'mock' ? <p>External feeds are off in mock mode.</p> : feeds?.feeds.length ? <ul>
            {feeds.feeds.map(feed => <li key={feed.name}>
              <strong>{feed.name.replaceAll('_', ' ')}</strong>
              <span>{feedState(feed, ready ? lastUpdatedAt : null)}</span>
              <span>Last success: {timestamp(feed.last_poll)}</span>
            </li>)}
          </ul> : <p>Feed status unavailable.</p>}
        </div>
      </section>
    </main>
  </div>;
}
