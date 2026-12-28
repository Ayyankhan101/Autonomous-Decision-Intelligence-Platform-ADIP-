/**
 * The 3D city inside City Ops: the scene (`CityScene`), the labels over it, and the one View panel.
 * Selection, focus and following go through the ops store, the same one that the 2D map, the case panel
 * and the Presenter use, so all of them show the same case.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { LocateFixed } from 'lucide-react';
import { ZONE_GEO } from '../../data/peshawarZones';
import type { Resource } from '../../types/api';
import { fastGraphics } from '../../lib/graphics';
import { tripLeft } from '../../lib/time';
import { phaseText } from '../ops/executionText';
import { endLock, followUnit, lockOnTrip } from '../ops/followUnit';
import { useTravel, type Journey } from '../ops/journeys';
import { RESOURCE_TYPE_LABEL, entityPos, projectLL, type OpsSnapshot } from '../ops/opsData';
import type { Pt } from '../ops/opsRouter';
import { useReducedMotion } from '../ops/opsSceneUtil';
import { OLD_CITY, OLD_CITY_ZOOM, useOpsStore } from '../ops/opsStore';
import { HOUSE, stationName, stationText, type Station } from '../ops/stations';
import { cameraGoal, fitView, type CameraGoal } from './camera';
import './city.css';
import { CityScene, type DragMode } from './CityScene';
import { LANDMARKS } from './landmarks';
import { TYPE_ICONS, UNIT_ICONS } from './marks';
import { buildCityModel, type PinModel, type UnitModel } from './model';
import { ViewPanel } from './ViewPanel';
import { HEAVY_COLOR, OTHER_COLOR, SLOW_COLOR, TAKEN_COLOR, wayLabels } from './ways';
import { worldPlan } from './world';

/** The more urgent pin keeps its full size when two pins meet. */
const PIN_RANK = { CRITICAL: 2, HIGH: 3, MEDIUM: 4, LOW: 5 } as const;
const NO_JOURNEYS: ReadonlyMap<string, Journey> = new Map();
/** The five zone centres, in kilometres. "Whole city" always shows all of them. */
const ZONE_POINTS: Pt[] = ZONE_GEO.map((zone) => {
  const [x, z] = projectLL(zone.centroid[0], zone.centroid[1]);
  return { x, z };
});

/** Where the stations are. Open ground is kept beside each, so parked vehicles are not hidden behind houses. */
function stations(resources: readonly Resource[]): Pt[] {
  const places = new Map<string, Pt>();
  for (const unit of resources) {
    const at = entityPos(unit.lat, unit.lon, unit.zone, unit.resource_id, 0.006);
    places.set(at.x.toFixed(3) + ',' + at.z.toFixed(3), at);
  }
  return [...places.values()];
}

/** A colour of the ways with its meaning in words. */
function Swatch({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span>
      <i style={{ background: color }} aria-hidden />
      {children}
    </span>
  );
}

export interface CityViewProps {
  snapshot: OpsSnapshot;
  /** A person moved the camera by hand. */
  onManualCamera?: () => void;
  /** The open case of City Operations. Without it the selection of the store is the case (the Presenter). */
  caseId?: string | null;
  /** The zone filter of City Operations. */
  zone?: string | null;
}

export function CityView({ snapshot, onManualCamera, caseId, zone }: CityViewProps) {
  const travel = useTravel();
  const reduced = useReducedMotion();
  const selection = useOpsStore((s) => s.selection);
  const following = useOpsStore((s) => s.following);
  /** The camera is locked on a vehicle that a person clicked, with its whole route in the picture. */
  const locked = useOpsStore((s) => !!s.following && !!s.focusPoint?.around);
  const quiet = useOpsStore((s) => s.quietRoutes);
  const untold = useOpsStore((s) => s.untold);
  const layers = useOpsStore((s) => s.layers);
  const resourceTypes = useOpsStore((s) => s.resourceTypes);
  const zoneFocus = useOpsStore((s) => s.zoneFocus);
  const search = useOpsStore((s) => s.search);
  const view = useOpsStore((s) => s.view);
  const quality = useOpsStore((s) => s.quality);
  const qualityChosen = useOpsStore((s) => s.qualityChosen);
  const qualityLowered = useOpsStore((s) => s.qualityLowered);
  const drawCrawl = useOpsStore((s) => s.drawCrawl);
  const running = !!travel?.running;
  const journeys = travel?.journeys ?? NO_JOURNEYS;
  const session = travel?.execution?.session;

  const rootRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<CityScene | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);
  /** The Presenter has a story beside the map. */
  const [presenter, setPresenter] = useState(false);
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  const [drag, setDrag] = useState<DragMode>('turn');
  /** The vehicle that was clicked: its details stay on screen until something else is clicked, or a new session starts. */
  const [picked, setPicked] = useState<{ unit: string; session?: number } | null>(null);
  const chosen = picked?.session === session ? picked?.unit : null;
  // The latest values, for code that runs once at mount.
  const latest = useRef<{ snapshot: OpsSnapshot; onManualCamera?: () => void; points: Pt[]; units: UnitModel[]; travel: typeof travel }>({ snapshot, onManualCamera, points: [], units: [], travel });

  const model = useMemo(
    () => buildCityModel({ snapshot, journeys, session, selection, caseId, zone, following, quiet, untold, layers, resourceTypes, zoneFocus, search }),
    [snapshot, journeys, session, selection, caseId, zone, following, quiet, untold, layers, resourceTypes, zoneFocus, search],
  );
  const ways = useMemo(() => (view.routes ? wayLabels(model.routes) : []), [model, view.routes]);
  /** A route with known traffic is drawn: say what its colours mean. */
  const busy = view.routes && model.routes.some((route) => route.emphasised && route.traffic.length > 0);
  // In the Presenter the story follows vehicles too. Only a lock that the person asked for has something to unlock there.
  const held = !presenter || locked ? model.units.find((unit) => unit.followed) : undefined;
  useEffect(() => {
    latest.current = { snapshot, onManualCamera, points: model.pins.filter((pin) => pin.open), units: model.units, travel };
  });
  useEffect(() => endLock(model.units, travel?.loading), [model, travel?.loading]);
  /** A click on a vehicle shows its details, and one that is on a trip gets the camera. Null: a click on something else. */
  const pick = useCallback((id: string | null) => {
    const { units, travel: now, onManualCamera: moved } = latest.current;
    setPicked(id ? { unit: id, session: now?.execution?.session } : null);
    const unit = units.find((one) => one.id === id);
    if (unit && lockOnTrip(unit)) moved?.();
  }, []);

  // A route preview from the 2D map is not the simulation: it must not drive the vehicles here.
  useEffect(() => {
    latest.current.travel?.stop();
  }, []);

  useLayoutEffect(() => setPresenter(!!rootRef.current?.closest('.p-map')), []);

  // The scene is built after the page has painted a message. A cancelled mount (React StrictMode) never builds it.
  useEffect(() => {
    let made: CityScene | null = null;
    const timer = window.setTimeout(() => {
      try {
        // Without a graphics chip the first frame at full quality would block the page for seconds.
        if (!fastGraphics() && !useOpsStore.getState().qualityChosen) useOpsStore.setState({ quality: 'low', qualityLowered: true });
        made = new CityScene({
          host: hostRef.current!,
          labels: labelsRef.current!,
          stage: stageRef.current!,
          plan: worldPlan(stations(latest.current.snapshot.resources)),
          quality: useOpsStore.getState().quality,
          hooks: {
            onUserCamera: () => {
              // Called for every frame of a move.
              if (useOpsStore.getState().following) useOpsStore.setState({ following: null });
              latest.current.onManualCamera?.();
            },
            onPick: pick,
            onProblem: setFailure,
            onPerf: ({ quality: lower, crawl }) => {
              if (lower) useOpsStore.setState({ quality: lower, qualityLowered: true });
              if (crawl !== undefined) useOpsStore.setState({ drawCrawl: crawl });
            },
          },
        });
        useOpsStore.setState({ drawCrawl: false });
        setScene(made);
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        setFailure(new Error(/webgl/i.test(text) ? 'This browser cannot draw 3D (WebGL is not available).' : text));
      }
    }, 30);
    return () => {
      window.clearTimeout(timer);
      made?.dispose();
      setScene(null);
    };
  }, [pick]);

  useEffect(() => {
    scene?.setModel(model);
  }, [scene, model]);
  useEffect(() => {
    scene?.setLayers(view);
  }, [scene, view]);
  useEffect(() => {
    scene?.setQuality(quality);
  }, [scene, quality]);
  useEffect(() => {
    scene?.setMotion(reduced, running);
  }, [scene, reduced, running]);
  useEffect(() => {
    scene?.setFollow(following, locked);
  }, [scene, following, locked]);
  useEffect(() => {
    scene?.setDrag(drag);
  }, [scene, drag]);
  useEffect(() => {
    scene?.setAutoQuality(!qualityChosen);
  }, [scene, qualityChosen]);

  /**
   * Pixels that the View panel and the bars at the bottom cover. A tall panel takes a strip at the left. A collapsed one
   * is only a bar at the top.
   */
  const covered = useCallback((target: CityScene) => {
    const box = rootRef.current?.getBoundingClientRect();
    const panel = rootRef.current?.querySelector('.city-tools')?.getBoundingClientRect();
    const foot = rootRef.current?.querySelector('.city-foot')?.getBoundingClientRect();
    const insetBottom = box && foot?.height ? box.bottom - foot.top : 0;
    // On a phone the panel is a bar above the canvas, as wide as the scene (see city.css).
    if (!box || !panel || panel.width >= box.width - 1) return { insetLeft: 0, insetTop: 0, insetBottom };
    const tall = panel.height >= 0.4 * target.size().height;
    return { insetLeft: tall ? panel.right - box.left + 16 : 0, insetTop: tall ? 0 : panel.bottom - box.top + 8, insetBottom };
  }, []);

  // The view of the whole city: every zone centre and every open incident, in the part of the canvas that the
  // View panel does not cover.
  const fit = (target: CityScene, places: readonly Pt[] = [...ZONE_POINTS, ...latest.current.points]): CameraGoal | null => {
    const { width, height } = target.size();
    if (!rootRef.current || !width || !height) return null;
    return fitView(places, { width, height, ...covered(target), margin: 56 });
  };
  useEffect(() => {
    if (!scene) return;
    const { insetLeft, insetTop, insetBottom } = covered(scene);
    scene.setInsets(insetLeft, insetTop, insetBottom);
  }, [scene, covered, open, full, presenter, held, busy, ways]);

  // The camera goes where the store says: the Presenter, the map, the case panel and the buttons all write it.
  useEffect(() => {
    if (!scene) return;
    const goalOf = (state: ReturnType<typeof useOpsStore.getState>) => {
      const around = !state.following && state.focusPoint?.around;
      return (around && fit(scene, around)) || (state.focusPoint || state.zoneFocus ? cameraGoal(state) : cameraGoal(state, fit(scene)));
    };
    const state = useOpsStore.getState();
    // Nobody has moved the camera yet: with open incidents the page starts on the whole city, else in the old city.
    const untouched = state.focusPoint === OLD_CITY && state.zoom === OLD_CITY_ZOOM && !state.zoneFocus && !state.following;
    scene.goTo((untouched && latest.current.points.length ? fit(scene) : null) ?? goalOf(state), { instant: true, follow: !!state.following });
    scene.start(); // the effects above have given it everything to draw
    return useOpsStore.subscribe((next, prev) => {
      if (next.focusPoint !== prev.focusPoint || next.zoom !== prev.zoom || next.zoneFocus !== prev.zoneFocus || next.resetIndex !== prev.resetIndex) {
        // Now, and not after the next render: the distance of a locked view depends on it.
        scene.setFollow(next.following, !!next.focusPoint?.around);
        scene.goTo(goalOf(next), { home: next.resetIndex !== prev.resetIndex, follow: !!next.following });
      }
    });
  }, [scene]);

  // Full screen takes the whole shell, so the note about simulated vehicles and map data stays on screen.
  const shell = useCallback(() => rootRef.current?.closest<HTMLElement>('.ops-view-shell') ?? rootRef.current, []);
  useEffect(() => {
    const update = () => setFull(document.fullscreenElement !== null && document.fullscreenElement === shell());
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, [shell]);

  // A scene that cannot be drawn goes to the error boundary of City Ops, which offers the 2D map.
  if (failure) throw failure;

  const store = useOpsStore;
  const pickIncident = (pin: PinModel) => {
    store.getState().select({ kind: 'incident', id: pin.id });
    store.setState({ focusPoint: { x: pin.x, z: pin.z }, zoom: 2200, zoneFocus: null, following: null });
  };
  const pickUnit = (unit: UnitModel) => {
    if (unit.incident && model.pins.some((pin) => pin.id === unit.incident)) store.getState().select({ kind: 'incident', id: unit.incident });
    else store.getState().select({ kind: 'resource', id: unit.id });
    pick(unit.id);
  };
  /** Near enough to tell the stations of a zone from each other. */
  const goToStation = ({ x, z }: Station) => {
    onManualCamera?.();
    store.setState({ focusPoint: { x, z }, zoom: 450, zoneFocus: null, following: null });
  };
  const follow = (unit: UnitModel) => {
    if (following === unit.id) return store.setState({ following: null });
    const resource = snapshot.resources.find((one) => one.resource_id === unit.id);
    if (resource) followUnit(resource, unit.point);
  };
  /** On a phone the open panel lies over the map: a choice that moves the camera closes it. */
  const andShow = <T extends unknown[]>(choose: (...args: T) => void) => (...args: T) => {
    choose(...args);
    if (!window.matchMedia('(max-width: 720px), (max-height: 559px)').matches) return;
    setOpen(false);
    // The pressed button goes away with the panel, and a screen reader would fall back to the top of the page.
    const panel = rootRef.current?.querySelector('.city-tools');
    if (panel?.contains(document.activeElement)) panel.querySelector<HTMLElement>('.tools-h')?.focus({ preventScroll: true });
  };
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void shell()?.requestFullscreen?.()?.catch(() => {});
  };

  return (
    <div className="city-scene" ref={rootRef} data-testid="city-scene">
      <div className="city-stage" ref={stageRef}>
      <div className="city-canvas" ref={hostRef} />
      <div className="city-labels" ref={labelsRef}>
        {view.names &&
          LANDMARKS.map((l) => (
            <span key={l.name} data-kind="name" data-rank="9" data-x={l.pos.x} data-y={l.kind === 'fort' ? 62 : 42} data-z={l.pos.z} data-max="3600">
              <b className="city-name">{l.name}</b>
            </span>
          ))}
        {view.names &&
          ZONE_GEO.map((zone) => {
            const [x, z] = projectLL(zone.centroid[0], zone.centroid[1]);
            return (
              <span key={zone.id} data-kind="name" data-rank="8" data-x={x} data-y={14} data-z={z} data-max="40000">
                <b className="city-name">{zone.name}</b>
              </span>
            );
          })}
        {ways.map((way) => (
          <span key={way.key} data-kind="way" data-rank={way.taken ? 2 : 3} data-spots={way.spots.map((p) => `${p.x},${p.z}`).join(' ')}>
            <span className={way.taken ? 'city-way taken' : 'city-way'}>
              <b>{way.title}</b>
              <span>{way.detail}</span>
            </span>
          </span>
        ))}
        {/* The houses come before the pins in the page: a pin is painted over a house and gets the click. */}
        {view.stations &&
          model.stations.flatMap((station) => {
            const Icon = UNIT_ICONS[station.type];
            const text = stationText(station);
            const place = { 'data-x': station.x, 'data-y': 0, 'data-z': station.z };
            return [
              <span key={'station-' + station.id} data-kind="station" data-rank="7.5" data-text={text} {...place}>
                <button type="button" className={'city-station u-' + station.type} aria-label={text} onClick={() => goToStation(station)}>
                  <svg viewBox="0 0 24 34" aria-hidden>
                    <path d={HOUSE} />
                  </svg>
                  <Icon size={13} aria-hidden />
                </button>
              </span>,
              view.names && (
                <span key={'station-name-' + station.id} data-kind="name" data-rank="9" data-max="1300" {...place}>
                  <b className="city-name">{stationName(station)}</b>
                </span>
              ),
            ];
          })}
        {model.pins.map((pin) => {
          const Icon = TYPE_ICONS[pin.type];
          return (
            <span key={pin.id} data-kind="pin" data-rank={pin.selected ? 0 : pin.priority ? PIN_RANK[pin.priority] : 6} data-x={pin.x} data-y={16} data-z={pin.z}>
              <button
                type="button"
                className="city-pin"
                style={{ '--pin': pin.color, opacity: pin.dimmed ? 0.45 : 1 } as CSSProperties}
                aria-label={pin.label}
                aria-pressed={pin.selected}
                title={pin.label}
                onClick={() => pickIncident(pin)}
              >
                <Icon size={16} aria-hidden />
                {pin.letter && <i aria-hidden>{pin.letter}</i>}
              </button>
            </span>
          );
        })}
        {model.units
          .filter((unit) => unit.id === chosen || unit.selected || unit.followed)
          .map((unit) => (
            <span key={'chip-' + unit.id} data-kind="chip" data-rank="1" data-unit={unit.id}>
              <span className={'city-chip u-' + unit.type}>
                <b>
                  {RESOURCE_TYPE_LABEL[unit.type]} {unit.id.toUpperCase()}
                </b>
                <span>{phaseText(unit.phase) || unit.status}</span>
                {/* The Presenter writes the rest of the trip below the map. */}
                {!presenter && unit.secondsLeft != null && <span>{tripLeft(unit.metresLeft, unit.secondsLeft)}</span>}
              </span>
            </span>
          ))}
        {model.units
          .filter((unit) => unit.onTrip || unit.selected || unit.followed)
          .map((unit) => {
            const Icon = UNIT_ICONS[unit.type];
            return (
              <span key={'unit-' + unit.id} data-kind="badge" data-rank={unit.selected || unit.followed ? 1 : 7} data-unit={unit.id}>
                <button
                  type="button"
                  className={'city-unit u-' + unit.type}
                  style={{ opacity: unit.dimmed ? 0.45 : 1 }}
                  aria-label={unit.label}
                  aria-pressed={unit.selected || unit.followed}
                  title={unit.label}
                  onClick={() => pickUnit(unit)}
                >
                  <Icon size={13} aria-hidden />
                </button>
              </span>
            );
          })}
      </div>
      </div>
      <ViewPanel
        open={open}
        onToggle={() => setOpen(!open)}
        presenter={presenter}
        fullscreen={full}
        onFullscreen={fullscreen}
        onZoom={(factor) => scene?.zoomBy(factor)}
        drag={drag}
        onDrag={setDrag}
        onTurn={(angle, tilt) => scene?.turnBy(angle, tilt)}
        onWhole={andShow(() => store.getState().resetView())}
        onOld={andShow(() => store.setState({ focusPoint: { ...OLD_CITY }, zoom: OLD_CITY_ZOOM, zoneFocus: null, following: null }))}
        layers={view}
        onLayer={(layer) => store.getState().toggleView(layer)}
        incidents={model.pins.filter((pin) => pin.open)}
        onIncident={andShow(pickIncident)}
        trips={model.trips}
        following={following}
        onFollow={andShow(follow)}
        quality={quality}
        onQuality={(next) => store.setState({ quality: next, qualityChosen: true, qualityLowered: false, drawCrawl: false })}
        qualityLowered={qualityLowered}
        crawl={drawCrawl}
        loaded={snapshot.state !== null}
        zoneFocus={zoneFocus}
      />
      <div className={open ? 'city-foot beside' : 'city-foot'}>
        {busy && (
          <div className="city-traffic" data-testid="city-traffic">
            <p>
              <Swatch color={TAKEN_COLOR}>Way taken</Swatch>
              {ways.length > 0 && <Swatch color={OTHER_COLOR}>Other way</Swatch>}
              <Swatch color={SLOW_COLOR}>Slow traffic</Swatch>
              <Swatch color={HEAVY_COLOR}>Heavy traffic</Swatch>
            </p>
            <small>Traffic is simulated, not real data.{ways.length > 0 && <span> The unit takes the fastest way.</span>}</small>
          </div>
        )}
        {held && (
          <div className="city-lock" data-testid="city-lock">
            <LocateFixed size={15} aria-hidden />
            <span role="status">
              Camera locked on {RESOURCE_TYPE_LABEL[held.type]} {held.id.toUpperCase()}
            </span>
            <button type="button" className="city-btn" onClick={() => store.setState({ following: null })}>
              Unlock
            </button>
          </div>
        )}
      </div>
      {!scene && (
        <div className="city-building" role="status">
          <strong>Drawing the city</strong>
          <span>This takes a few seconds the first time.</span>
        </div>
      )}
    </div>
  );
}
