import { ArrowRight } from 'lucide-react';
import { RELOAD_MS, useLoad, useThrottled } from '../../hooks/useLoad';
import { usePageParams } from '../../hooks/usePageParams';
import { overviewLines, readTrustTab, type LineLink, type TrustTab } from '../../lib/trust';
import { historyApi } from '../../services/history';
import { LoadProblem, Panel, Tabs } from '../parts';
import { PageLink, StateBadge } from './bits';
import { Chain } from './Chain';
import { ChecksTab } from './ChecksTab';
import { Fairness } from './Fairness';
import { Trace } from './Trace';
import { useBusy } from './useBusy';
import './trust.css';

const TABS: [TrustTab, string][] = [
  ['overview', 'Overview'],
  ['trace', 'Decision trace'],
  ['checks', 'Policy checks'],
  ['fairness', 'Fairness'],
  ['chain', 'Audit chain'],
];

function To({ link }: { link: LineLink }) {
  return (
    <PageLink view={'tab' in link ? 'audit' : link.view} params={'tab' in link ? { tab: link.tab, record: null } : undefined} className="btn">
      {link.label} <ArrowRight size={14} aria-hidden />
    </PageLink>
  );
}

const VOICES: [string, string][] = [
  ['Severity classifier', 'Rates how serious a report is. It gives a rating and a score. It does not decide anything.'],
  ['Laya, the AI adviser', 'Suggests a priority and whether a person should look. Its advice alone cannot send a unit.'],
  ['Policy, fixed rules', 'Applies fixed rules to each report, and can stop one early. Only policy or a person can allow a dispatch.'],
  ['A person', 'Can approve, change, reject or ask for another check. Each change is signed with a name and a written reason.'],
];

function Overview({ version }: { version: number }) {
  const analytics = useLoad('analytics', (signal) => historyApi.analytics({}, signal), version);
  // The chain is checked again with every new version. A check that takes more than a moment makes the old result not current.
  const { late, track } = useBusy(800);
  const chain = useLoad('chain-summary', (signal) => track(() => historyApi.chain({ limit: 1 }, signal)), version);
  const lines = overviewLines(
    { data: chain.data, error: chain.error, loading: chain.loading, running: late },
    { data: analytics.data, error: analytics.error, loading: analytics.loading },
  );
  return (
    <>
      <Panel title="What protects a decision" note="Each line shows the state of one safeguard now, and where to see the proof.">
        {analytics.error && <LoadProblem error={analytics.error} retry={analytics.retry} />}
        {chain.error && <LoadProblem error={chain.error} retry={chain.retry} />}
        <ul className="gov">
          {lines.map((line) => (
            <li key={line.id} className={`s-${line.tone}`} role={line.tone === 'red' ? 'alert' : undefined}>
              <div className="gov-main">
                <b>{line.title}</b> <StateBadge status={line} />
                <p>{line.text}</p>
              </div>
              {line.figure && <strong>{line.figure}</strong>}
              <To link={line.link} />
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="Four separate parts of a decision" note="Each part is stored on its own. None of them is called the decision by itself.">
        <dl className="voices">
          {VOICES.map(([name, text]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <div className="row">
          <PageLink view="audit" params={{ tab: 'trace' }} className="btn">
            See one decision step by step <ArrowRight size={14} aria-hidden />
          </PageLink>
        </div>
      </Panel>
    </>
  );
}

/** Trust & Audit: what protects a decision, how one was made, and whether the records can be believed. */
export function TrustPage(props: { version: number }) {
  const version = useThrottled(props.version, RELOAD_MS);
  const [params, setParams] = usePageParams();
  const tab = readTrustTab(params.tab);
  return (
    <div className="px trust">
      <Tabs
        label="Trust and Audit sections"
        value={tab}
        items={TABS}
        onChange={(next) => setParams({ tab: next === 'overview' ? null : next, record: next === 'trace' ? params.record : null })}
      />
      <div className="trust-body">
        {tab === 'overview' && <Overview version={version} />}
        {tab === 'trace' && <Trace version={version} record={params.record} onPick={(record) => setParams({ record })} />}
        {tab === 'checks' && <ChecksTab version={version} />}
        {tab === 'fairness' && <Fairness version={version} />}
        {tab === 'chain' && <Chain version={version} />}
      </div>
      <p className="soft">
        Only the audit chain can show that records were changed after they were written. The decision history is a convenience copy. Vehicles, positions and trips in
        these records are simulated. This page does not claim that the system is ready for real emergencies.
      </p>
    </div>
  );
}
