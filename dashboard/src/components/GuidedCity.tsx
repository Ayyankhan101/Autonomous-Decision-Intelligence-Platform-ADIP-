import { EventRail } from './EventRail';
import { describeUnit } from './ops/executionText';
import { Maximize, Minimize } from 'lucide-react';
import { useRef } from 'react';
import { ExecutionStatus, PlaybackSpeed } from './ExecutionStatus';
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Play, Pause, LocateFixed, Menu, ArrowRight } from 'lucide-react';
import { api } from '../services/api';
import { ZONE_GEO } from '../data/peshawarZones';
import { outcome, words, differences } from '../lib/story';
import { latestDecisionByIncident } from '../lib/decisions';
import type { WhatIfResult } from '../types/api';
import {
  INCIDENT_TYPE_LABEL,
  RESOURCE_TYPE_LABEL,
  entityPos,
  type OpsSnapshot,
} from './ops/opsData';
import { useOpsStore } from './ops/opsStore';
import { assignments, useTravel } from './ops/journeys';
import { PeshawarMap } from './PeshawarMap';
import './guided.css';

const City = lazy(() =>
  import('./ops/OpsView').then((m) => ({ default: m.OpsView })),
);
const scenarios = [
  ['Emergency response', 'Submit a simulated building fire in Central Core.'],
  [
    'Competing emergencies',
    'Submit two fires in North Sector. Both draw on the same fleet.',
  ],
  [
    'Conflicting reports',
    'Submit conflicting evidence for review by the decision engine.',
  ],
  [
    'Resource scarcity',
    'Remove one ambulance in an isolated copy for the latest eligible incident.',
  ],
];
type Props = {
  snapshot: OpsSnapshot;
  selected: string | null;
  select: (id: string) => void;
  onReported: (id: string, decisionId?: string) => void;
  connected: boolean;
  refresh: () => void;
  exit: () => void;
  menu: () => void;
  children: ReactNode;
};

export function GuidedCity({
  snapshot,
  selected,
  select,
  onReported,
  connected,
  refresh,
  exit,
  menu,
  children,
}: Props) {
  const stage = useRef<HTMLElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const update = () =>
      setFullscreen(document.fullscreenElement === stage.current);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);
  const { state, incidents, resources, decisions, auditEntries } = snapshot;
  const [scenario, choose] = useState(0);
  const [auto, setAuto] = useState(
    () => !matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const [map, setMap] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [fork, setFork] = useState<{
    result: WhatIfResult;
    baseline: typeof decisions;
  } | null>(null);
  const travel = useTravel()!;
  const incident = incidents.find((i) => i.incident_id === selected);
  const decision =
    incident &&
    latestDecisionByIncident(decisions.filter((d) => !d.dry_run)).get(
      incident.incident_id,
    );
  if (
    fork &&
    !incidents.some((i) => i.incident_id === fork.result.decision.incident_id)
  )
    setFork(null);
  const trip = [...travel.journeys.values()].find(
    (j) => j.incident === selected && j.track,
  );
  const showing =
    travel.active && trip && (!travel.unit || travel.unit === trip.id);
  const playing =
    showing && trip && trip.progress !== null && trip.progress < 1;
  const execution = travel.execution;
  const [execute, setExecute] = useState(true);
  const [fresh, setFresh] = useState(true);
  const supported = !!execution && state?.feed_mode === 'mock';
  const moving = execution?.units.find(
    (u) =>
      u.incident_id === selected &&
      (u.phase === 'travelling' || u.phase === 'returning'),
  );
  const focusId = moving?.resource_id ?? (playing ? trip.id : null);
  const positioned =
    incident &&
    (state?.feed_mode === 'mock' ||
      (incident.lat != null && incident.lon != null));
  const position = positioned
    ? entityPos(incident.lat, incident.lon, incident.zone, incident.incident_id)
    : null;
  const x = position?.x,
    z = position?.z;
  function aim() {
    if (x != null && z != null)
      useOpsStore.setState({
        zoneFocus: null,
        focusPoint: { x, z },
        zoom: 2300,
        following: null,
      });
  }
  useEffect(() => {
    const store = useOpsStore.getState();
    const prior = {
      zoom: store.zoom,
      focusPoint: store.focusPoint,
      zoneFocus: store.zoneFocus,
      following: store.following,
      layers: store.layers,
      resourceTypes: store.resourceTypes,
      search: store.search,
    };
    useOpsStore.setState({
      zoom: 560,
      zoneFocus: null,
      following: null,
      focusPoint: { x: -0.45, z: 0.03 },
      search: '',
      layers: {
        buildings: true,
        incidents: true,
        resources: true,
        zones: true,
      },
      resourceTypes: {
        ambulance: true,
        fire_truck: true,
        police_unit: true,
        flood_response_unit: true,
        traffic_management_unit: true,
      },
    });
    return () => useOpsStore.setState(prior);
  }, []);
  useEffect(() => {
    if (!auto) {
      useOpsStore.setState({ following: null });
      return;
    }
    if (x == null || z == null) {
      useOpsStore.setState({
        zoom: 560,
        focusPoint: { x: -0.45, z: 0.03 },
        following: null,
        zoneFocus: null,
      });
      return;
    }
    useOpsStore.setState({
      focusPoint: { x, z },
      zoom: focusId ? 2550 : 2200,
      following: focusId,
      zoneFocus: null,
    });
  }, [auto, x, z, focusId, selected]);
  useEffect(
    () =>
      useOpsStore.subscribe((next, prev) => {
        if (
          next.selection?.kind === 'incident' &&
          (prev.selection?.kind !== 'incident' ||
            prev.selection.id !== next.selection.id) &&
          next.selection.id !== selected
        )
          select(next.selection.id);
      }),
    [selected, select],
  );
  useEffect(() => {
    const store = useOpsStore.getState();
    if (selected && store.selection?.id !== selected)
      store.select({ kind: 'incident', id: selected });
    if (!selected && store.selection?.kind === 'incident') store.select(null);
  }, [selected]);
  const run = async (action: () => Promise<void>, label: string) => {
    setBusy(label);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      refresh();
      setBusy('');
    }
  };
  const start = () =>
    run(
      async () => {
        setFork(null);
        travel.stop();
        if (scenario === 3) {
          const result = await api.runWhatIf('remove_one_ambulance');
          setFork({ result, baseline: decisions });
          select(result.decision.incident_id);
          return;
        }
        const startFresh = supported && execute && fresh && scenario === 0;
        if (startFresh) {
          await api.startSimulation();
          setAuto(
            !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          );
          await api.setExecutionSpeed(2);
        } else {
          if (supported && execute && !execution.enabled)
            await api.setExecutionSpeed(2);
          if (!state?.running) await api.resumeSimulation();
        }
        const report = async (second = false) => {
          const response = second
            ? await api.injectSecondEmergency({
                incident_type: 'fire',
                zone: 'north',
              })
            : scenario === 2
              ? await api.injectBadData({ mode: 'conflicting_reports' })
              : await api.injectIncident({
                  incident_type: 'fire',
                  zone: scenario === 1 ? 'north' : 'central',
                  severity: 'severe',
                  ...(scenario === 0 &&
                  supported &&
                  (execute || execution.enabled)
                    ? { lat: 34.007, lon: 71.575 }
                    : {}),
                });
          if (!response.ok || !response.incident_id)
            throw Error(
              'No incident ID returned. Check the event timeline before retrying.',
            );
          onReported(response.incident_id, response.decision_ids.at(-1));
        };
        await report();
        if (scenario === 1) {
          refresh();
          await report(true);
        }
      },
      scenario === 3
        ? 'Running the isolated comparison…'
        : 'Submitting reports and waiting for the simulation…',
    );
  const confirmed = assignments(snapshot).filter(
    (a) => a.incident === selected,
  );
  const assigned = resources.filter((r) =>
    confirmed.some((a) => a.id === r.resource_id),
  );
  const advice = decision?.laya;
  const model = decision?.signals?.severity;
  const logged =
    decision &&
    auditEntries.some(
      (a) =>
        !a.dry_run &&
        a.decision_id === decision.decision_id &&
        a.incident_id === selected,
    );
  const sandbox =
    fork && selected === fork.result.decision.incident_id && incident
      ? fork
      : null;
  const toggle = () =>
    run(async () => {
      if (state?.running) await api.pauseSimulation();
      else await api.resumeSimulation();
    }, 'Updating simulation…');
  const responseUnit = execution?.units.find(
    (unit) => unit.incident_id === selected,
  );
  const headlines: Record<string, string> = {
    assigned: 'A response has been assigned',
    dispatched: 'Help has been dispatched',
    travelling: 'Help is on the way',
    arrived: 'Responders have arrived',
    responding: 'The response is underway',
    resolved: 'The incident has been resolved',
    returning: 'The unit is returning to station',
    released: 'The unit is ready again',
    route_unavailable: 'A road connection is unavailable',
    cancelled: 'The journey has stopped',
  };
  const review =
    decision?.state === 'HOLD_FOR_HUMAN' ||
    decision?.state === 'CONTENTION_ESCALATION';
  const reviewExplanation =
    decision?.state === 'CONTENTION_ESCALATION'
      ? 'The response needs operator review because resources are constrained.'
      : 'Automatic dispatch is on hold. An operator needs to review the report and evidence.';
  const headline =
    busy ||
    (!connected
      ? 'Last received snapshot'
      : sandbox
        ? 'Ambulance removal test'
        : review
          ? outcome[decision.state]
          : responseUnit && headlines[responseUnit.phase]
            ? headlines[responseUnit.phase]
            : incident
              ? `${INCIDENT_TYPE_LABEL[incident.incident_type]} reported`
              : 'Ready to begin');
  const narration = sandbox
    ? 'Compare the isolated decision in the scenario panel.'
    : review
      ? reviewExplanation
      : responseUnit && headlines[responseUnit.phase]
        ? responseUnit.eta_s != null
          ? `${responseUnit.eta_s}s simulated ETA`
          : incident
            ? INCIDENT_TYPE_LABEL[incident.incident_type] +
              ' · ' +
              responseUnit.resource_id.toUpperCase()
            : describeUnit(responseUnit)
        : incident
          ? decision
            ? outcome[decision.state]
            : 'The incident is recorded. Decision evidence will appear when available.'
          : 'Choose a scenario to see how JevCity turns a report into a coordinated response.';
  return (
    <section ref={stage} className="guided">
      <header>
        <button aria-label="Open navigation" onClick={menu}>
          <Menu size={16} />
        </button>
        <strong>
          JevCity <span> / Presenter</span>
        </strong>
        <time>
          {state?.simulated_time.slice(11, 19) ?? '—'} ·{' '}
          {connected ? (state?.running ? 'Running' : 'Paused') : 'Disconnected'}
        </time>
        {execution?.enabled ? (
          <PlaybackSpeed connected={connected} refresh={refresh} />
        ) : (
          <small>Clock advances with events</small>
        )}
        <button onClick={toggle} disabled={!state || !connected || !!busy}>
          {state?.running ? <Pause size={14} /> : <Play size={14} />}
          {state?.running ? 'Pause' : 'Resume'}
        </button>
        {typeof document.documentElement.requestFullscreen === 'function' && (
          <button
            aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            title="Fullscreen"
            onClick={() => {
              const change = document.fullscreenElement
                ? document.exitFullscreen()
                : stage.current?.requestFullscreen();
              void change?.catch(() =>
                setError('Fullscreen is unavailable in this browser.'),
              );
            }}
          >
            {fullscreen ? <Minimize size={17} /> : <Maximize size={17} />}
          </button>
        )}
        <button onClick={exit} data-testid="mode-operations">
          Operations <ArrowRight size={15} />
        </button>
      </header>
      <div className="guide-layout">
        <div className="guide-outcome" role="status">
          <span className="cinema-location">
            <i />
            {incident
              ? ZONE_GEO.find((zone) => zone.id === incident.zone)?.name
              : 'Peshawar'}{' '}
            · Educational simulation
          </span>
          <h2 key={headline}>{headline}</h2>
          <p>{narration}</p>
        </div>
        <div className="guide-stage">
          <div className="guide-tools">
            <button onClick={() => setMap(!map)}>
              {map ? '3D City' : '2D Map'}
            </button>
            {!map && (
              <>
                <button onClick={aim} disabled={!position}>
                  <LocateFixed size={15} />
                  Focus incident
                </button>
                <label>
                  <input
                    type="checkbox"
                    checked={auto}
                    onChange={(e) => setAuto(e.target.checked)}
                  />{' '}
                  Auto camera
                </label>
              </>
            )}
            <span>
              {resources.filter((r) => r.status === 'available').length} of{' '}
              {resources.length} units ready
            </span>
          </div>
          <div className="guide-scene">
            {map ? (
              <PeshawarMap
                frameRoute={auto}
                live={state?.feed_mode === 'live'}
                incidents={incidents}
                resources={resources}
                decisions={decisions}
                selectedIncidentId={selected}
                onSelectIncident={select}
              />
            ) : (
              <Suspense fallback="Loading Peshawar…">
                <City
                  presenting
                  snapshot={snapshot}
                  isConnected={connected}
                  onManualCamera={() => setAuto(false)}
                />
              </Suspense>
            )}
          </div>
        </div>
        <aside>
          <label>
            Guided scenario
            <select
              value={scenario}
              disabled={!!busy}
              onChange={(e) => {
                choose(Number(e.target.value));
                setFork(null);
                setError('');
              }}
            >
              {scenarios.map(([title], n) => (
                <option key={title} value={n}>
                  {title}
                </option>
              ))}
            </select>
          </label>
          <p>
            {scenarios[scenario][1]}{' '}
            {scenario === 0 && supported && execute && fresh
              ? 'Starts a new simulation. Existing incidents and vehicle activity will be cleared.'
              : scenario !== 3
                ? 'Adds reports to this session and resumes it if paused.'
                : !incidents.length
                  ? 'Report an incident first.'
                  : ''}
          </p>
          {supported && !execution.enabled && scenario !== 3 && (
            <label className="sim-opt-in">
              <input
                type="checkbox"
                checked={execute}
                disabled={!!busy}
                onChange={(e) => setExecute(e.target.checked)}
              />{' '}
              Run eligible assignments until reset
            </label>
          )}
          {supported && execute && scenario === 0 && (
            <label className="sim-opt-in">
              <input
                type="checkbox"
                checked={fresh}
                onChange={(event) => setFresh(event.target.checked)}
                disabled={!!busy}
              />{' '}
              Start a fresh session
            </label>
          )}
          <button
            className="guide-start"
            disabled={
              !connected ||
              !state ||
              !!busy ||
              (scenario === 3 && !incidents.length)
            }
            onClick={() => {
              if (
                supported &&
                execute &&
                fresh &&
                scenario === 0 &&
                (incidents.length > 0 || state?.running) &&
                !window.confirm(
                  'Start a fresh simulation and clear the current incidents and vehicle activity?',
                )
              )
                return;
              void start();
            }}
          >
            <Play size={15} />
            Start Demonstration
          </button>
          {error && <p role="alert">{error}</p>}
          {incident && (
            <>
              <select
                aria-label="Inspect incident"
                value={selected ?? ''}
                onChange={(e) => {
                  setFork(null);
                  travel.stop();
                  select(e.target.value);
                }}
              >
                {incidents.map((i) => (
                  <option key={i.incident_id} value={i.incident_id}>
                    {i.incident_id} · {INCIDENT_TYPE_LABEL[i.incident_type]} ·{' '}
                    {i.zone}
                  </option>
                ))}
              </select>
              {sandbox ? (
                <>
                  {differences(
                    latestDecisionByIncident(sandbox.baseline).get(selected!),
                    sandbox.result,
                  ).map((line) => (
                    <p key={line}>{line}</p>
                  ))}
                  <strong>Map shows the primary simulation.</strong>
                </>
              ) : (
                <>
                  <p>
                    {INCIDENT_TYPE_LABEL[incident.incident_type]} reported at{' '}
                    {incident.first_seen_simulated.slice(11, 19)} ·{' '}
                    {incident.report_count}{' '}
                    {incident.report_count === 1 ? 'report' : 'reports'}.{' '}
                    {positioned
                      ? incident.lat == null
                        ? 'Approximate zone location.'
                        : 'Report coordinates.'
                      : 'Location unavailable.'}
                  </p>
                  {decision && (
                    <>
                      <strong>
                        {execution?.enabled ? 'Simulated response' : 'Response'}
                      </strong>
                      {execution?.enabled ? (
                        <ExecutionStatus
                          incident={incident.incident_id}
                          kind={incident.incident_type}
                        />
                      ) : (
                        <>
                          <p>
                            {assigned
                              .map(
                                (r) =>
                                  RESOURCE_TYPE_LABEL[r.type] +
                                  ' ' +
                                  r.resource_id.toUpperCase(),
                              )
                              .join(', ') || 'No confirmed assignment.'}{' '}
                            {decision.state === 'HOLD_FOR_HUMAN'
                              ? 'An operator must review this case.'
                              : assigned.length
                                ? 'assigned. Arrival is unconfirmed.'
                                : ''}
                          </p>
                          {trip ? (
                            <>
                              <button
                                disabled={!travel.running}
                                onClick={() => travel.play(trip.id)}
                              >
                                {showing && travel.playing
                                  ? 'Pause illustration'
                                  : showing
                                    ? 'Replay or resume journey'
                                    : 'Illustrate journey'}{' '}
                                · {trip.id}
                              </button>
                              <p>
                                {trip.source === 'OSRM'
                                  ? 'Estimated road route'
                                  : 'Sketch between nearby streets'}{' '}
                                · 12s illustration only. No vehicle telemetry.{' '}
                                {showing && trip.progress === 1
                                  ? 'Preview ended. Arrival is not confirmed.'
                                  : ''}
                              </p>
                              {showing && (
                                <>
                                  <progress
                                    aria-label="Illustrative route progress"
                                    value={trip.progress ?? 0}
                                    max={1}
                                  />
                                  <button onClick={travel.stop}>
                                    Exit illustration
                                  </button>
                                </>
                              )}
                            </>
                          ) : (
                            !!assigned.length && (
                              <p>
                                {travel.loading
                                  ? 'Checking road connections…'
                                  : 'No usable road path for this assignment. Movement is unavailable.'}
                              </p>
                            )
                          )}
                        </>
                      )}
                      <p>
                        {state?.audit_write_failed
                          ? 'Audit write failed.'
                          : logged
                            ? 'Matching audit entry in loaded history.'
                            : 'No matching audit entry in loaded history.'}{' '}
                        {decision.decision_id}
                      </p>
                    </>
                  )}
                </>
              )}
            </>
          )}
        </aside>
      </div>
      <EventRail snapshot={snapshot} selected={selected} onSelect={select} />
      <footer>
        Educational simulation ·{' '}
        {state?.feed_mode === 'live'
          ? 'Live feed mode includes inferred incidents'
          : state?.feed_mode === 'mock'
            ? 'Simulated reports'
            : 'Feed mode unavailable'}{' '}
        · LAYA runtime {state?.laya_mode ?? 'unknown'} · Effects, nearby
        structures are illustrative.{' '}
        {execution?.enabled
          ? 'Offline road simulation · no real GPS or dispatch.'
          : 'Preview routes only · no real dispatch.'}
      </footer>
      <details>
        <summary>Advanced details · decision flow and evidence</summary>
        {decision && !sandbox && (
          <section className="guide-evidence" aria-label="Decision explanation">
            <div>
              <strong>Model estimate</strong>
              <p>
                {model?.prediction
                  ? 'Severity estimated as ' + words(model.prediction) + '.'
                  : 'No severity estimate returned.'}{' '}
                {decision.signals?.traffic?.predicted_congestion_delta != null
                  ? 'Traffic impact was also estimated.'
                  : ''}
              </p>
            </div>
            <div>
              <strong>LAYA advice</strong>
              <p>
                {advice?.status === 'ok'
                  ? [
                      advice.suggested_priority &&
                        words(advice.suggested_priority) + ' priority',
                      advice.recommended_resource_type &&
                        words(advice.recommended_resource_type),
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'No suggestion recorded.'
                  : 'No usable advisory returned.'}
              </p>
            </div>
            <div>
              <strong>Policy and oversight</strong>
              <p>
                {words(decision.priority)} priority ·{' '}
                {decision.reasons[0] || 'No detailed reason was recorded.'}
              </p>
            </div>
          </section>
        )}
        {children}
      </details>
    </section>
  );
}
