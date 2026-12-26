import { Suspense, lazy, useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Box, Check, ChevronLeft, ChevronRight, CircleAlert, Clock, LocateFixed, Map as MapIcon, Maximize, Menu, Minimize, Minus, Pause, Play, RotateCcw } from 'lucide-react';
import { useCan } from '../hooks/useAccess';
import { useIncidentDetail } from '../hooks/useIncidentDetail';
import { clockMoves } from '../lib/clock';
import { assessedRecord, auditOf, comparisonRecord, decidedPriority, judgedRecord, reportsDisagree, type Case } from '../lib/cases';
import {
  DISPATCH,
  RULES,
  SCENARIOS,
  UNITS,
  WHY,
  chapters,
  clockRuns,
  counter,
  findShown,
  onMap,
  reachedStep,
  recommended,
  sameTimeNote,
  standing,
  startScenario,
  stepFrom,
  storyStages,
  tell,
  type Chapter,
  type Show,
} from '../lib/presenter';
import { fastGraphics } from '../lib/graphics';
import { whatNow } from '../lib/now';
import { isUnreadable } from '../lib/reports';
import { STAGE_GROUPS, stagesOf, type Stage } from '../lib/stages';
import { clockTime, tripLeft } from '../lib/time';
import { api } from '../services/api';
import type { OverrideType } from '../types/api';
import { Assessment, Explanation, NowBox, PeopleSteps, Reports, RulesApplied, UnitsCompared } from './CasePanel';
import { DecisionStages } from './DecisionStages';
import { PlaybackSpeed } from './ExecutionStatus';
import { unitName } from '../lib/explain';
import { phaseText } from './ops/executionText';
import { useTravel } from './ops/journeys';
import { INCIDENT_TYPE_LABEL, entityPos, type OpsSnapshot } from './ops/opsData';
import { useOpsStore, type Selection } from './ops/opsStore';
import { useReducedMotion } from './ops/opsSceneUtil';
import { More } from './parts';
import { PeshawarMap } from './PeshawarMap';
import { unitReviewView } from './unitReview';
import './presenter.css';

const City = lazy(() => import('./ops/OpsView').then((m) => ({ default: m.OpsView })));

type ScenarioId = keyof typeof SCENARIOS;
const IDS = Object.keys(SCENARIOS) as ScenarioId[];
/** How long a step stays on screen while the story plays. From the dispatch on, the simulated unit sets the pace. */
const READ_MS = 7000;
const WATCH_MS = 3000;

interface PresenterProps {
  cases: Case[];
  snapshot: OpsSnapshot;
  isConnected: boolean;
  lastUpdatedAt: number | null;
  refresh: () => Promise<void>;
  onOverride: (incidentId: string, type?: OverrideType) => void;
  onCloseIncident: (incidentId: string) => void;
  onOpenRecord: (incidentId: string) => void;
  /** A new session started, so nothing from the previous one may stay open. */
  onReset: () => void;
  onMenu: () => void;
}

/** What the Presenter last told the simulation clock to do. */
interface HeldClock {
  running: boolean;
  /** Someone else changed the clock, or it could not be set. The Presenter then leaves it alone until Play. */
  lost: 'changed' | 'failed' | null;
}

const reason = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure));

export function Presenter(props: PresenterProps) {
  const { cases, snapshot, isConnected, lastUpdatedAt, refresh, onReset, onMenu } = props;
  const { state, incidents, decisions, resources, auditEntries } = snapshot;
  const reduced = useReducedMotion();
  const [choice, setChoice] = useState<ScenarioId>('A');
  const [show, setShow] = useState<(Show & { scenario: ScenarioId | null }) | null>(null);
  const [view, setView] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [mode, setMode] = useState<'3d' | '2d'>(() => (fastGraphics() ? '3d' : '2d'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clock, setClock] = useState<HeldClock>({ running: false, lost: null });
  /** The person pressed Pause, so the clock also stays stopped after they leave. */
  const [stopped, setStopped] = useState(false);
  /** The person moved the map away from the story. It stays theirs until they give it back. */
  const [free, setFree] = useState(false);

  const item = show ? findShown(cases, show) : undefined;
  const stages = item && storyStages(stagesOf(item, { execution: state?.execution, live: state?.feed_mode === 'live', audit: auditOf(item, auditEntries) }));
  const reached = stages ? reachedStep(stages) : 0;
  const at = Math.min(view, reached);
  const closed = item?.status === 'closed';
  const finished = closed && at === reached;
  const running = playing && !finished;
  const next = stages ? stepFrom(at, stages, 1) : at;
  const previous = stages ? stepFrom(at, stages, -1) : at;
  const waiting = !!stages && next === at && stages[at].status === 'attention';

  const supported = !!state?.execution && state.feed_mode === 'mock';
  const session = show ? standing(show, state?.execution?.session) : 'other';
  const own = session === 'own';
  const controls = own && !clock.lost;
  const clockWanted = clockRuns(at, running, closed);
  /** The case waits at this step only because the clock is held. */
  const holding = controls && !!item && !clockWanted && next === at && at >= DISPATCH && !waiting;

  /* ---------- the clock ---------- */
  const mounted = useRef(false);
  const writing = useRef<Promise<void> | null>(null);
  const polls = useRef(0);
  /** The person paused the unit on its way, so the clock stays stopped when they leave. */
  const keepStopped = stopped && at >= DISPATCH;
  useEffect(() => {
    if (busy || !controls || !item || writing.current || clock.running === clockWanted) return;
    writing.current = (clockWanted ? api.resumeSimulation() : api.pauseSimulation()).then(
      () => {
        writing.current = null;
        // The page closed before the clock stopped, so nobody is left to start it again.
        if (!mounted.current) return void (clockWanted || keepStopped || api.resumeSimulation().catch(() => {}));
        polls.current = 0;
        setClock({ running: clockWanted, lost: null });
        void refresh();
      },
      (failure) => {
        writing.current = null;
        setClock((last) => ({ ...last, lost: 'failed' }));
        setPlaying(false);
        setError(`The simulation clock could not be ${clockWanted ? 'started' : 'stopped'}. ${reason(failure)}`);
      },
    );
  }, [busy, controls, item, clock, clockWanted, keepStopped, refresh]);
  // The first answer after a write can still be older than the write.
  const reported = state?.running;
  useEffect(() => {
    polls.current += 1;
    if (!controls || writing.current || polls.current < 2 || reported === undefined || reported === clock.running) return;
    setClock((last) => ({ ...last, lost: 'changed' }));
    setPlaying(false);
    // Only a new answer of the backend counts, not a write of this page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastUpdatedAt]);

  // Without this, the rest of the product would stay paused after the Presenter closes.
  // Also after a failed resume, and before the first data of the new session arrives.
  const holds = session !== 'other' && !clock.running && clock.lost !== 'changed' && !keepStopped;
  const release = useRef(holds);
  useEffect(() => {
    release.current = holds;
  }, [holds]);
  useEffect(() => {
    mounted.current = true;
    let given = false;
    const give = () => {
      given = release.current;
      if (given) void api.resumeSimulation(true).catch(() => {});
      release.current = false;
    };
    // The browser can bring a closed page back as it was. The clock runs then, because this page started it.
    const revive = (event: PageTransitionEvent) => {
      if (!event.persisted || !given) return;
      polls.current = 0;
      setClock({ running: true, lost: null });
    };
    window.addEventListener('pagehide', give);
    window.addEventListener('pageshow', revive);
    return () => {
      mounted.current = false;
      window.removeEventListener('pagehide', give);
      window.removeEventListener('pageshow', revive);
      give();
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  /* ---------- the story ---------- */
  useEffect(() => {
    if (!running || next === at) return;
    const timer = setTimeout(() => setView(next), at >= DISPATCH ? WATCH_MS : READ_MS);
    return () => clearTimeout(timer);
  }, [running, next, at]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      // A clock request that is still on its way must not arrive in the middle of a new session.
      await writing.current;
      await action();
    } catch (failure) {
      if (mounted.current) setError(reason(failure));
    }
    if (!mounted.current) return;
    await refresh();
    setBusy(false);
  };
  /** A new session removes everything in the current one. The case of the Presenter itself needs no question. */
  const mayClear = () =>
    cases.every((other) => other === (own ? item : undefined)) ||
    window.confirm('Start a fresh simulation and clear the current incidents and vehicle activity?');
  // A scenario starts a session and sends reports. A role without both rights can still follow an incident.
  const mayRun = [useCan('simulate'), useCan('report')].every(Boolean);
  const start = (scenario: ScenarioId) => {
    if (!mayRun || busy || !isConnected || !state || (supported && !mayClear())) return;
    setChoice(scenario);
    void run(async () => {
      const started = await startScenario(api, SCENARIOS[scenario], { supported });
      if (!mounted.current) {
        if (started.session !== null) await api.resumeSimulation();
        return;
      }
      if (supported) onReset();
      polls.current = 0;
      setClock({ running: false, lost: null });
      setShow({ ...started, scenario, before: state.execution?.session });
      setFree(false);
      setView(0);
      setStopped(false);
      setPlaying(!reduced);
    });
  };
  const follow = (id: string) => {
    const chosen = cases.find(({ incident }) => incident.incident_id === id);
    if (!chosen) return;
    setError(null);
    setShow({ id, decisionId: chosen.decision?.decision_id ?? null, session: null, scenario: null });
    setFree(false);
    setView(0);
    setStopped(false);
    setPlaying(!reduced);
  };
  const reset = (scenario = choice) => {
    if (busy || (own && !mayClear())) return;
    const leave = () => {
      if (session === 'loading' && release.current) void api.resumeSimulation().catch((failure) => setError(reason(failure)));
      setChoice(scenario);
      setShow(null);
      setFree(false);
      setView(0);
      setPlaying(false);
      setError(null);
    };
    if (!own) return leave();
    void run(async () => {
      await api.resetSimulation();
      if (!mounted.current) return;
      onReset();
      leave();
    });
  };
  // A story that plays can always be paused, also while its first data still loads.
  const canPlay = running || (!busy && isConnected && !waiting && (mayRun || !!show));
  const play = () => {
    if (!canPlay) return;
    if (!show) return start(choice);
    if (finished) {
      if (own && show.scenario) return start(show.scenario);
      setView(0);
    }
    setError(null);
    if (clock.lost) {
      polls.current = 0;
      setClock({ running: !!state?.running, lost: null });
    }
    setStopped(running);
    setPlaying(!running);
  };
  const goTo = (step: number) => {
    setView(step);
    // Someone who looks back after the end wants to explain a step, so the story must not run on by itself.
    if (finished) setPlaying(false);
    if (clock.lost === 'failed') setClock({ running: !!state?.running, lost: null });
  };
  const forward = () => {
    if (!show) play();
    else if (next !== at) goTo(next);
    // The unit can only go on while the clock runs.
    else if (holding) play();
  };
  const back = () => previous !== at && goTo(previous);

  useEffect(() => {
    // Arrows and a slide clicker (Page Up, Page Down) work wherever the focus is, except in a field, a dialog or the map.
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : document.body;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.repeat) return;
      if (target.closest('input, textarea, select') || document.querySelector('[role=dialog], dialog[open]')) return;
      const moves = target.closest('.leaflet-container, .scroll-x');
      if (event.key === 'PageDown' || (event.key === 'ArrowRight' && !moves)) forward();
      else if (event.key === 'PageUp' || (event.key === 'ArrowLeft' && !moves)) back();
      else if (event.key === ' ' && !target.closest('button, a, summary, .leaflet-container')) play();
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* ---------- the map ---------- */
  const routed = useCamera(item, at, snapshot, free);
  const onManualCamera = useCallback(() => setFree(true), []);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const update = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);
  const toggleFull = () => {
    // The whole document, because the form for a signed decision is outside this page section.
    const change = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    change.catch(() => setError('Full screen is not available in this browser.'));
  };
  const keep = useCallback(() => {}, []);

  let clockText = clockMoves(state) ? 'Clock running' : 'Clock paused';
  if (!isConnected) clockText = 'Disconnected';
  else if (controls && item && !state?.running && !stopped) clockText = 'Clock held for this story';

  let hint = 'Space plays or pauses. Arrow keys change the step.';
  if (waiting) hint = 'Waiting for a person. Decide in the panel to continue.';
  else if (clock.lost === 'changed' && own) hint = 'The clock was changed outside the Presenter. Press Play to control it again.';
  else if (holding) hint = 'The clock is held. Press Play or Next to let the unit move.';
  else if (running && state?.running && next === at && at >= DISPATCH) hint = 'The unit is working. Next opens when this stage is done.';
  else if (item && !own && !closed && at >= DISPATCH && state && !clockMoves(state)) hint = 'The simulation clock is paused, so nothing moves.';

  const others = cases.filter(({ incident }) => incident.incident_id !== show?.id);
  // After a mouse click the button gives the focus back, so Space plays and pauses again.
  const letGo = (event: MouseEvent) => {
    if (event.detail && document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
  };
  return (
    <section className="px present" aria-label="Presenter">
      <div className={'p-main' + (show ? '' : ' solo')}>
        <div className="p-view">
          <div className="p-top" onClick={letGo}>
            <button type="button" className="icon-btn p-menu" aria-label="Open navigation" onClick={onMenu}>
              <Menu size={17} aria-hidden />
            </button>
            <span className="sim-tag">{show?.scenario ? 'Simulated scenario' : state?.feed_mode === 'live' ? 'Live session' : 'Simulated session'}</span>
            <span className="p-clock">
              <Clock size={13} aria-hidden /> {state ? clockTime(state.simulated_time) : 'No time yet'} <span>{clockText}</span>
            </span>
            <div className="seg" role="group" aria-label="View">
              <button type="button" aria-pressed={mode === '3d'} onClick={() => setMode('3d')}>
                <Box size={14} aria-hidden /> 3D
              </button>
              <button type="button" aria-pressed={mode === '2d'} onClick={() => setMode('2d')}>
                <MapIcon size={14} aria-hidden /> 2D
              </button>
            </div>
            {typeof document.documentElement.requestFullscreen === 'function' && (
              <button type="button" className="icon-btn" aria-label={full ? 'Leave full screen' : 'Full screen'} title="Full screen" onClick={toggleFull}>
                {full ? <Minimize size={16} aria-hidden /> : <Maximize size={16} aria-hidden />}
              </button>
            )}
          </div>
          <div className="p-map">
            {mode === '3d' ? (
              <Suspense fallback={<p className="soft">Loading 3D city…</p>}>
                <City presenting snapshot={snapshot} isConnected={isConnected} onManualCamera={onManualCamera} />
              </Suspense>
            ) : (
              <PeshawarMap
                frameRoute
                live={state?.feed_mode === 'live'}
                incidents={incidents}
                resources={resources}
                decisions={decisions}
                selectedIncidentId={item?.incident.incident_id ?? null}
                onSelectIncident={keep}
              />
            )}
            {!show && (
              <div className="p-start">
                <h2>Choose a scenario</h2>
                <p>Each one shows how a report becomes a decision, and who is in control at each step.</p>
                <div className="p-cards">
                  {IDS.map((id) => (
                    <button key={id} type="button" className={id === choice ? 'on' : ''} disabled={!mayRun || busy || !isConnected || !state} onClick={() => start(id)}>
                      <b>
                        {id}: {SCENARIOS[id].name}
                      </b>
                      <span>{SCENARIOS[id].about}</span>
                      <em>
                        <Play size={14} aria-hidden /> Play
                      </em>
                    </button>
                  ))}
                </div>
                {!mayRun && <p>Your role cannot start a scenario. {cases.length ? 'You can follow an incident of this session.' : 'This session has no incident to follow yet.'}</p>}
                {mayRun && state && !supported && (
                  <p>This session cannot simulate vehicles, so no vehicle will move. A scenario adds its reports to this session.</p>
                )}
                {cases.length > 0 && (
                  <label className="field">
                    <span>Or follow an incident of this session</span>
                    <select value="" disabled={busy} onChange={(event) => follow(event.target.value)}>
                      <option value="" disabled>
                        Choose an incident
                      </option>
                      {cases.map(({ incident }) => (
                        <option key={incident.incident_id} value={incident.incident_id}>
                          {incident.incident_id} · {isUnreadable(incident) ? 'Unreadable report' : `${INCIDENT_TYPE_LABEL[incident.incident_type]} · ${incident.zone}`}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {busy && <p role="status">Starting the simulation…</p>}
                {error && (
                  <p className="err" role="alert">
                    {error}
                  </p>
                )}
              </div>
            )}
          </div>
          {item && stages && (
            <MapStrip
              item={item}
              stage={stages[at]}
              routed={routed}
              clock={state?.running ?? false}
              onStory={free && mode === '3d' ? () => setFree(false) : undefined}
            />
          )}
        </div>
        {show && (
          <aside className="p-side" aria-label="This step">
            {item && stages ? (
              <Story
                {...props}
                key={show.decisionId ?? show.id}
                item={item}
                at={at}
                reached={reached}
                error={error}
                onLatest={() => goTo(reached)}
                finale={
                  finished && (
                    <div className="row">
                      <button type="button" className="btn primary" disabled={!item.decision} onClick={() => props.onOpenRecord(show.id)}>
                        Open decision record
                      </button>
                      {show.scenario && own && (
                        <button type="button" className="btn" disabled={busy} onClick={() => start(show.scenario === 'A' ? 'B' : 'A')}>
                          Play scenario {show.scenario === 'A' ? 'B' : 'A'}
                        </button>
                      )}
                    </div>
                  )
                }
              />
            ) : (
              <div className="p-body">
                <p role="status">
                  {busy || session === 'loading' ? 'Loading the case…' : `${show.id} is not in the latest data. The simulation may have been reset outside the Presenter.`}
                </p>
                {error && <p className="err">{error}</p>}
                {!busy && (
                  <div className="row">
                    <button type="button" className="btn" onClick={() => reset()}>
                      Choose a scenario
                    </button>
                  </div>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      <footer className="p-bar" onClick={letGo}>
        <ol className="p-line" aria-label="Timeline">
          {(stages ? chapters(stages, at) : EMPTY).map((chapter) => (
            <li key={chapter.label} className={'c-' + chapter.state + (chapter.here ? ' here' : '') + (chapter.note === 'Needs a person' ? ' hold' : '')}>
              <button
                type="button"
                disabled={chapter.to === null}
                aria-current={chapter.here ? 'step' : undefined}
                onClick={() => chapter.to !== null && goTo(chapter.to)}
              >
                <i aria-hidden>
                  {chapter.state === 'done' && <Check size={11} strokeWidth={3.5} />}
                  {chapter.state === 'none' && <Minus size={11} strokeWidth={3.5} />}
                  {chapter.state === 'open' && <b />}
                </i>
                <span>{chapter.label}</span>
                {chapter.note ? <small>{chapter.note}</small> : <span className="sr">{SAID[chapter.state]}</span>}
                {chapter.part && <small className="soft">{chapter.part}</small>}
              </button>
            </li>
          ))}
        </ol>
        <div className="p-ctl">
          <label className="field">
            <span>Scenario</span>
            <select value={show && !show.scenario ? 'follow' : choice} disabled={busy || !mayRun} onChange={(event) => reset(event.target.value as ScenarioId)}>
              {IDS.map((id) => (
                <option key={id} value={id}>
                  {id}: {SCENARIOS[id].name}
                </option>
              ))}
              {show && !show.scenario && <option value="follow">{show.id}</option>}
            </select>
          </label>
          {/* A disabled button swallows the arrow keys, so these three only say that they are off. */}
          <div className="p-btns">
            <button type="button" className="btn" aria-disabled={!stages || previous === at} onClick={back}>
              <ChevronLeft size={16} aria-hidden /> Previous
            </button>
            <button type="button" className="btn primary play" aria-disabled={!canPlay} onClick={play}>
              {running ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />} {running ? 'Pause' : finished ? 'Replay' : 'Play'}
            </button>
            <button type="button" className="btn" aria-disabled={!stages || (next === at && !holding)} onClick={() => stages && forward()}>
              Next <ChevronRight size={16} aria-hidden />
            </button>
            <button type="button" className="btn" disabled={!show || busy} onClick={() => reset()}>
              <RotateCcw size={14} aria-hidden /> Reset
            </button>
          </div>
          {own && <PlaybackSpeed connected={isConnected} refresh={refresh} />}
          <p className="soft" role="status">
            {show ? hint : `${others.length ? `${others.length === 1 ? '1 incident' : `${others.length} incidents`} in this session. ` : ''}${mayRun ? 'Choose a scenario to begin.' : cases.length ? 'Choose an incident to follow.' : 'There is no incident to follow yet.'}`}
          </p>
        </div>
      </footer>
    </section>
  );
}

/**
 * What the stage on screen does on the map, and every unit of the case as the simulation has it now. The units
 * come from the same snapshot as the vehicles, in 3D and in 2D.
 */
function MapStrip({ item, stage, routed, clock, onStory }: { item: Case; stage: Stage; routed: boolean; clock: boolean; onStory?: () => void }) {
  const out = item.movement.filter((unit) => unit.phase !== 'assigned');
  return (
    <div className={'p-strip' + (stage.status === 'attention' ? ' hold' : '')} data-testid="map-strip">
      <p>{onMap(item, stage, { gone: out.length > 0, routed })}</p>
      {!out.length && item.decision && stage.number <= UNITS && (
        <small>ADIP recorded its first decision at {clockTime(item.history[0].decision_time_simulated)}. The map follows the stages.</small>
      )}
      {out.map((unit) => (
        <p className="p-unit" key={unit.resource_id}>
          <b>{unitName(unit.resource_id, unit.category)}</b>
          <span>{phaseText(unit.phase)}</span>
          {unit.progress != null && unit.eta_s != null && (
            <>
              <progress max={1} value={unit.progress} aria-label={`${unit.resource_id} on the map`} />
              <span>
                {tripLeft(unit.remaining_m, unit.eta_s)}
                {!clock && ', paused'}
              </span>
            </>
          )}
        </p>
      ))}
      {onStory && (
        <button type="button" className="btn" onClick={onStory}>
          <LocateFixed size={14} aria-hidden /> Follow the story
        </button>
      )}
    </div>
  );
}

const EMPTY: Chapter[] = STAGE_GROUPS.map(({ label }) => ({
  label,
  to: null,
  state: 'wait',
  here: false,
  note: null,
  part: null,
}));
const SAID: Record<Chapter['state'], string> = { done: ', done', open: ', reached', wait: ', not reached', none: '' };

/**
 * Points both maps at the case on screen. Turning and zooming keep that. After a person has moved the map away
 * (`free`), no step takes it back. Tells whether the route of a unit is drawn.
 */
function useCamera(item: Case | undefined, at: number, { state }: OpsSnapshot, free: boolean) {
  const travel = useTravel();
  const id = item?.incident.incident_id;
  /** The selection that this page made. */
  const mine = useRef<Selection | null>(null);
  useEffect(() => {
    const { selection, zoom, focusPoint, zoneFocus, following, layers, resourceTypes, search } = useOpsStore.getState();
    useOpsStore.setState({
      search: '',
      zoneFocus: null,
      layers: { buildings: true, incidents: true, resources: true, zones: true },
      resourceTypes: { ambulance: true, fire_truck: true, police_unit: true, flood_response_unit: true, traffic_management_unit: true },
    });
    return () => {
      // A case that was opened from the search or the bell has already set its own selection and camera.
      const camera = useOpsStore.getState().selection === mine.current ? { selection, zoom, focusPoint, zoneFocus, following } : {};
      useOpsStore.setState({ layers, resourceTypes, search, quietRoutes: false, untold: null, ...camera });
    };
  }, []);

  // The unit that the story talks about: the one on its way, or else the one that is chosen.
  const trips = [...(travel?.journeys.values() ?? [])].filter((trip) => trip.track && trip.incident === id);
  const trip = trips.find((one) => one.reason !== 'returning') ?? trips[0];
  const moving = trip?.source === 'Simulation' && !['assigned', 'route_unavailable', 'returning'].includes(trip.reason ?? '');
  const followed = at >= DISPATCH && moving ? trip.id : null;
  const quiet = !!id && at < UNITS;
  const untold = id && at < RULES ? id : null;
  const incident = item?.incident;
  // The place of a report that could not be read is filled in by the backend, so it is not shown as one.
  const placed = incident && !isUnreadable(incident) && (state?.feed_mode !== 'live' || (incident.lat != null && incident.lon != null));
  const place = placed ? entityPos(incident.lat, incident.lon, incident.zone, incident.incident_id) : null;
  let [x, z, zoom] = place ? [place.x, place.z, 2200] : [-0.45, 0.03, 560];
  let route: readonly { x: number; z: number }[] | undefined;
  if (place && trip && at >= UNITS && !followed) {
    // Station and incident together.
    const [wide, deep] = [Math.abs(trip.from.x - place.x), Math.abs(trip.from.z - place.z)];
    [x, z] = [(trip.from.x + place.x) / 2, (trip.from.z + place.z) / 2];
    route = trip.track?.path;
    zoom = Math.max(400, Math.min(2200, 520 / Math.max(wide, deep * 1.7, 0.01)));
  }
  useEffect(() => {
    mine.current = id ? { kind: 'incident', id } : null;
    useOpsStore.setState({ selection: mine.current, quietRoutes: quiet, untold });
  }, [id, at, quiet, untold]); // every step selects the case again: a person may have picked another pin
  // The whole route in one picture. The path is a new array at every poll, so only its presence moves the camera.
  const path = useRef(route);
  useEffect(() => {
    path.current = route;
  });
  const whole = !!route;
  const [px, pz] = place ? [place.x, place.z] : [0, 0];
  useEffect(() => {
    if (free) return;
    const around = path.current && [...path.current, { x: px, z: pz }];
    useOpsStore.setState({ focusPoint: { x, z, around }, zoom: followed ? 2550 : zoom, zoneFocus: null, following: followed });
  }, [id, at, free, followed, x, z, zoom, px, pz, whole]);
  return !quiet && !!trip;
}

interface StoryProps extends PresenterProps {
  item: Case;
  at: number;
  reached: number;
  error: string | null;
  onLatest: () => void;
  finale: ReactNode;
}

/** One step: what happened, why the step exists, and its evidence. */
function Story({ item, at, reached, snapshot, error, onLatest, finale, onOverride, onCloseIncident }: StoryProps) {
  const { state, auditEntries } = snapshot;
  const { incident, history, decision, policy } = item;
  const id = incident.incident_id;
  const loaded = useIncidentDetail(item);
  const audit = auditOf(item, auditEntries);
  const stages = storyStages(stagesOf(item, { execution: state?.execution, live: state?.feed_mode === 'live', audit, detail: loaded.detail }));
  const stage = stages[at];
  const { title, text } = tell(item, stage);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // In braces: scrollTo returns a promise in newer browsers, and React would call it as a cleanup.
    body.current?.scrollTo(0, 0);
  }, [at]);

  const disagree = reportsDisagree(item);
  const now = <NowBox item={item} snapshot={snapshot} presenting onOverride={(type) => onOverride(id, type)} onCloseIncident={() => onCloseIncident(id)} />;
  return (
    <>
      <header>
        <p>
          {counter(stage)}
        </p>
        <div aria-live="polite">
          <h2>{title}</h2>
          <p className="lead">{text}</p>
        </div>
        <p className="soft">{WHY[stage.key]}</p>
        {at < reached && (
          <button type="button" className="link" onClick={onLatest}>
            You are looking back. Go to the latest step
          </button>
        )}
      </header>
      <div className="p-body" ref={body} tabIndex={0} role="region" aria-label="Evidence for this step">
        {error && (
          <p className="err" role="alert">
            {error}
          </p>
        )}
        {evidence(stage)}
        {finale}
      </div>
    </>
  );

  function evidence({ key, status, facts, warnings }: Stage): ReactNode {
    const latest = at === reached;
    const compared = key === 'units' ? comparisonRecord(item) : null;
    // The box and the table say some of these facts themselves.
    const said = [latest && status !== 'done' ? whatNow(item, state).text : '', (compared && unitReviewView(compared).basis) ?? ''];
    const lines = facts.filter((line) => !said.some((text) => text.includes(line.replace(/\.$/, ''))));
    const notes = (
      <>
        {warnings.map((line) => (
          <p className="verdict" key={line}>
            <CircleAlert size={15} aria-hidden /> {line}
          </p>
        ))}
        {lines.length > 0 && (
          <ul className="p-facts">
            {lines.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        )}
      </>
    );
    switch (key) {
      case 'received':
        return <Reports item={item} loaded={loaded} disagree={false} firstOnly />;
      case 'compared':
        return <Reports item={item} loaded={loaded} disagree={disagree} />;
      case 'assessment':
        return policy ? <Assessment policy={policy} assessed={assessedRecord(item)} latest={policy} priority={decidedPriority([policy])} layaMode={state?.laya_mode} /> : null;
      case 'rules': {
        const judged = judgedRecord(item) ?? policy;
        return (
          <>
            {notes}
            {judged && <RulesApplied decision={judged} />}
          </>
        );
      }
      case 'approval': {
        if (!latest || status !== 'attention')
          return (
            <>
              {notes}
              {sameTimeNote(item) && <p className="soft">{sameTimeNote(item)}</p>}
              {decision && (
                <More title="Why this recommendation" open={!item.ruling?.override}>
                  <Explanation item={item} layaMode={state?.laya_mode} />
                </More>
              )}
            </>
          );
        const advice = recommended(item);
        return (
          <>
            {now}
            {advice && (
              <p>
                <b>Recommended next step:</b> {advice}
              </p>
            )}
            {notes}
            <More title={disagree ? 'The reports disagree' : 'The report'} open>
              <Reports item={item} loaded={loaded} disagree={disagree} />
            </More>
            {policy && (
              <More title="AI assessment and policy decision">
                <Assessment policy={policy} assessed={assessedRecord(item)} latest={policy} priority={decidedPriority([policy])} layaMode={state?.laya_mode} />
              </More>
            )}
          </>
        );
      }
      case 'units':
        return (
          <>
            {latest && status === 'attention' && now}
            {notes}
            {compared && <UnitsCompared decision={compared} heldIds={item.units.map((unit) => unit.resource_id)} />}
          </>
        );
      case 'outcome':
        return (
          <>
            {status !== 'done' && now}
            {notes}
            <PeopleSteps history={history} audit={audit} />
            <More title="Every step with its time" open={status === 'done'}>
              <DecisionStages stages={stages} />
            </More>
          </>
        );
      default:
        return (
          <>
            {latest && key !== 'checks' && now}
            {notes}
          </>
        );
    }
  }
}
