import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Activity, ArrowUpRight, ClipboardCheck, FileCheck, ListChecks, MapPin, Navigation, Pause, Play, Radio, Repeat, RotateCcw, Settings2, ShieldCheck, StepForward, Truck, X } from 'lucide-react';
import { IncidentMap } from './IncidentMap';
import { Inspector, Preview } from './Inspector';
import { buildAudit, dispatchPlan, lastStage, runChecks, scenarios, stageAt, stageEvidence, stageStatus, stages, tabs, verifyAudit, type AuditEvent, type CivicTab, type Scenario } from './replay';
import './civic.css';

const tabIcons = [Activity, MapPin, ShieldCheck, Truck, Navigation];
type Drawer = 'audit' | 'tools' | 'preview';
type Speed = 1 | 2 | 4;

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    const trigger = document.activeElement;
    node?.showModal();
    return () => {
      node?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return <dialog ref={dialog} className="civic-drawer" aria-labelledby="civic-drawer-heading" onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header><div><p className="civic-label">JevCity Command Center</p><h2 id="civic-drawer-heading">{title}</h2></div><button className="civic-icon-button" aria-label="Close drawer" onClick={onClose}><X size={20} /></button></header>
    <div className="civic-drawer-body">{children}</div>
  </dialog>;
}

type Checks = Awaited<ReturnType<typeof runChecks>>;

function Proof({ scenario, events, preparing, journalError }: { scenario: Scenario; events: AuditEvent[]; preparing: boolean; journalError: boolean }) {
  const [verification, setVerification] = useState<Awaited<ReturnType<typeof verifyAudit>> | null>(null);
  const [checks, setChecks] = useState<Checks | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');

  async function validate() {
    if (!events.length) return;
    try {
      setVerification(await verifyAudit(events));
    } catch {
      setError('The browser could not verify the hash chain.');
    }
  }

  async function checkFixtures() {
    setChecking(true);
    try {
      setChecks(await runChecks());
    } catch {
      setError('Fixture checks could not finish. Hash verification requires localhost or HTTPS.');
    } finally {
      setChecking(false);
    }
  }

  function exportAudit() {
    if (!events.length) return;
    const payload = { schema: 'jevcity.civic.audit.v1', source: 'local fixture replay', hashFields: ['sequence', 'scenario', 'stage', 'detail', 'previousHash'], scenario: scenario.id, recordCount: events.length, head: events.at(-1)?.hash, events };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `jevcity-${scenario.id}-audit.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <>
    <p className="civic-note">Local session records cover the stages reached when you opened this drawer. The server audit has its own records and verification.</p>
    {journalError && <p className="civic-notice" role="alert">Hashing is unavailable. Open the workspace on localhost or HTTPS to verify and export the chain.</p>}
    {error && <p className="civic-notice" role="alert">{error}</p>}
    <div className="civic-actions"><button className="civic-button" disabled={preparing || !events.length} onClick={() => void validate()}>Verify hash chain</button><button className="civic-button" disabled={preparing || !events.length} onClick={exportAudit}>Export JSON</button></div>
    {verification && <p role="status" data-tone={verification.ok ? 'mint' : 'coral'}>{verification.ok ? `${verification.checked} records verified` : `Failed at record ${verification.failure}`}</p>}
    {preparing && !journalError && <p className="civic-pending" role="status">Building hash chain…</p>}
    {!preparing && !events.length && <p className="civic-pending">No records yet. Play or step the simulation to create evidence.</p>}
    <div className="civic-audit-list">{events.map((entry) => <details key={entry.hash}>
      <summary>{entry.sequence}. {entry.stage}</summary><p>{entry.detail}</p><dl className="civic-facts"><div><dt>Previous</dt><dd><code>{entry.previousHash}</code></dd></div><div><dt>SHA-256</dt><dd><code>{entry.hash}</code></dd></div></dl>
    </details>)}</div>
    <section className="civic-proof-checks">
      <h3>Demo checks</h3><p className="civic-note">Compare expected and actual fixture behavior. Predictor accuracy requires separate evaluation.</p>
      <button className="civic-button" onClick={() => void checkFixtures()} disabled={checking}>{checking ? 'Checking…' : 'Run demo checks'}</button>
      {checks && <><p role="status">{checks.filter(({ passed }) => passed).length} / {checks.length} checks passed</p><table className="civic-table"><thead><tr><th>Check</th><th>Expected</th><th>Actual</th></tr></thead><tbody>{checks.map((check) => <tr key={check.label}><th scope="row">{check.label}</th><td>{check.expected}</td><td><strong data-tone={check.passed ? 'mint' : 'coral'}>{check.passed ? 'Pass' : 'Fail'}</strong><small>{check.actual}</small></td></tr>)}</tbody></table></>}
    </section>
    <a className="civic-text-button" href="/dashboard?mode=operations&tab=audit">Open server audit <ArrowUpRight size={15} /></a>
  </>;
}

export function CivicWorkspace() {
  const [scenario, setScenario] = useState(scenarios[0]);
  const [run, setRun] = useState(0);
  const [speed, setSpeed] = useState<Speed>(1);
  const [tab, setTab] = useState<CivicTab>('Simulation');
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState(0);
  const [inspected, setInspected] = useState<number | null>(null);
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const [auditAt, setAuditAt] = useState(-1);
  const [journal, setJournal] = useState<AuditEvent[]>([]);
  const [journalError, setJournalError] = useState(false);
  const [removed, setRemoved] = useState<string[]>([]);
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const plan = useMemo(() => dispatchPlan(scenario), [scenario]);
  const finalStage = lastStage(scenario, plan);
  const duration = stages[finalStage].time;
  const reached = stageAt(elapsed);
  const finished = reached >= finalStage;
  const evidence = useMemo(() => stageEvidence(scenario, plan), [scenario, plan]);
  const status = finished ? finalStage === 6 ? 'Arrived' : plan.unit ? 'Route unavailable' : 'Dispatch blocked' : playing ? 'Running' : elapsed ? 'Paused' : 'Ready to play';

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    if (!playing || finished) return;
    let previous = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const advance = (now - previous) * speed;
      previous = now;
      setElapsed((value) => Math.min(duration, value + advance));
    }, reducedMotion ? 120 : 45);
    return () => window.clearInterval(timer);
  }, [playing, finished, speed, duration, reducedMotion, run]);

  useEffect(() => {
    if (journal.length >= reached + 1 || journalError) return;
    let active = true;
    buildAudit(scenario, plan, reached, journal).then((entries) => {
      if (active) setJournal(entries);
    }).catch(() => {
      if (active) setJournalError(true);
    });
    return () => { active = false; };
  }, [scenario, plan, reached, journal, journalError, run]);

  function reset(play: boolean) {
    setPlaying(play);
    setElapsed(0);
    setSelected(0);
    setInspected(null);
    setRemoved([]);
    setAuditAt(-1);
    setJournal([]);
    setJournalError(false);
    setDrawer(null);
    setRun((id) => id + 1);
  }

  function changeScenario(id: string) {
    const choice = scenarios.find((item) => item.id === id);
    if (choice) {
      setScenario(choice);
      reset(false);
    }
  }

  function step() {
    if (finished) return;
    setPlaying(false);
    setInspected(null);
    setElapsed(stages[reached + 1].time);
  }

  function selectTab(event: KeyboardEvent, index: number) {
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % tabs.length; break;
      case 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break;
      case 'Home': next = 0; break;
      case 'End': next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    setTab(tabs[next]);
    buttons.current[next]?.focus();
  }

  function openAudit() {
    setAuditAt(reached);
    setDrawer('audit');
  }

  return <div className="civic">
    <a className="civic-skip" href="#civic-main">Skip to workspace</a>
    <header className="civic-topbar">
      <div className="civic-top-inner">
        <a className="civic-brand" href="/" aria-label="JevCity home"><span><Activity size={23} strokeWidth={2.5} /></span><div><strong>JevCity</strong><small>COMMAND CENTER</small></div></a>
        <div className="civic-scenario"><label htmlFor="civic-scenario">Scenario</label><select id="civic-scenario" value={scenario.id} onChange={({ target }) => changeScenario(target.value)}>{scenarios.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select></div>
        <div className="civic-playback" aria-label="Playback controls">
          <button className="civic-button civic-primary" onClick={() => finished ? reset(true) : setPlaying(!playing)}>{finished ? <Repeat size={17} /> : playing ? <Pause size={17} /> : <Play size={17} />} {finished ? 'Replay' : playing ? 'Pause' : elapsed ? 'Resume' : 'Play'}</button>
          <button className="civic-icon-button" type="button" onClick={step} disabled={finished} aria-label="Step" title="Step"><StepForward size={17} /></button>
          <button className="civic-icon-button" type="button" onClick={() => reset(false)} aria-label="Reset simulation" title="Reset simulation"><RotateCcw size={17} /></button>
          <select aria-label="Playback speed" value={speed} onChange={({ target }) => setSpeed(Number(target.value) as Speed)}><option value="1">1×</option><option value="2">2×</option><option value="4">4×</option></select>
          <span className="civic-chip civic-run-status" role="status" data-tone={status === 'Dispatch blocked' ? 'coral' : status === 'Running' || status === 'Arrived' ? 'mint' : undefined}><i />{status}</span>
        </div>
        <button className="civic-icon-button civic-tools-button" type="button" aria-label="Advanced tools" onClick={() => setDrawer('tools')}><Settings2 size={18} /></button>
      </div>
    </header>
    <main className="civic-main" id="civic-main">
      <div className="civic-masthead">
        <div><p className="civic-label"><Radio size={14} /> Offline simulation <span>·</span> Seed 42 / 7</p><h1>Incident command</h1><p className="civic-subtitle">Follow a Peshawar incident from first report to verified response.</p></div>
        <div className="civic-masthead-actions">
          <a className="civic-button" href="/dashboard?mode=pilot">Open incident review <ArrowUpRight size={15} /></a>
          <button className="civic-button" onClick={openAudit}><FileCheck size={17} /> Audit &amp; checks</button>
        </div>
      </div>
      <div className="civic-tabs" role="tablist" aria-label="Incident workspace">
        {tabs.map((item, index) => {
          const Icon = tabIcons[index];
          return <button ref={(node) => { buttons.current[index] = node; }} key={item} id={`civic-tab-${index}`} aria-controls="civic-workspace" type="button" role="tab" aria-selected={tab === item} tabIndex={tab === item ? 0 : -1} onKeyDown={(event) => selectTab(event, index)} onClick={() => setTab(item)}><Icon size={17} /><span>{item}</span></button>;
        })}
      </div>
      <div className="civic-workspace" id="civic-workspace" role="tabpanel" aria-labelledby={`civic-tab-${tabs.indexOf(tab)}`} tabIndex={0}>
        <IncidentMap key={run} scenario={scenario} plan={plan} elapsed={elapsed} selected={selected} reducedMotion={reducedMotion} onSelect={(index) => { setSelected(index); setTab('Incident map'); }} />
        <Inspector tab={tab} scenario={scenario} plan={plan} reached={reached} elapsed={elapsed} selected={selected} onSelect={setSelected} onTab={setTab} onPreview={() => setDrawer('preview')} />
      </div>
      <section className="civic-panel civic-timeline" aria-label="Evidence timeline">
        <header className="civic-panel-head"><div><h2><ListChecks /> Evidence timeline</h2><p>Inspect the records as each stage is reached.</p></div><span className="civic-chip">{Math.max(0, reached + 1)} / {finalStage + 1} reached</span></header>
        <ol>{stages.map(({ label }, index) => {
          const state = stageStatus(index, reached, finalStage);
          return <li key={label}><button type="button" aria-pressed={inspected === index} disabled={index > reached} data-state={state} onClick={() => setInspected(inspected === index ? null : index)}><span className="civic-stage-number">{String(index + 1).padStart(2, '0')}</span><strong>{label}</strong><small>{state}</small></button></li>;
        })}</ol>
        {inspected !== null && <div className="civic-stage-detail"><ClipboardCheck size={17} /><p><strong>{stages[inspected].label}.</strong> {evidence[inspected]}</p></div>}
      </section>
      <footer className="civic-footer"><span>Seeded fixture data · Mock Laya · No real dispatch</span><a href="/">JevCity overview <ArrowUpRight size={13} /></a></footer>
    </main>
    {drawer === 'audit' && <Dialog title="Audit & checks" onClose={() => setDrawer(null)}><Proof scenario={scenario} events={journal.slice(0, auditAt + 1)} preparing={journal.length < auditAt + 1} journalError={journalError} /></Dialog>}
    {drawer === 'preview' && <Dialog title="What-if preview" onClose={() => setDrawer(null)}><Preview scenario={scenario} removed={removed} onChange={setRemoved} /></Dialog>}
    {drawer === 'tools' && <Dialog title="Advanced tools" onClose={() => setDrawer(null)}>
      <div className="civic-inset"><p className="civic-label">Service status</p><strong>Offline fixture replay</strong><p>Live feeds, hosted Laya, vision processing and server audit are unavailable in this workspace.</p></div>
      <p>Connect to the repository API to use policy modes, overrides, governance, incident lineage, vision evidence and server what-if tools.</p>
      <div className="civic-actions"><a className="civic-button" href="/dashboard?mode=operations">Server operations <ArrowUpRight size={15} /></a><a className="civic-button" href="/dashboard?mode=presenter">API decision flow <ArrowUpRight size={15} /></a></div>
      {reached >= 4 && Boolean(Object.keys(scenario.previews).length) && <button className="civic-button" onClick={() => setDrawer('preview')}>Open what-if preview</button>}
    </Dialog>}
  </div>;
}
