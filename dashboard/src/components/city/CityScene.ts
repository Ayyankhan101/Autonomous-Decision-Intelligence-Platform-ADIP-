/**
 * The daytime 3D city (plain three.js). It draws what `buildCityModel` says and nothing else.
 *
 * It draws only when something changes: a frame is requested by a new model, a camera move, a resize or
 * a motion that is still going. An idle scene costs nothing. It pauses while the tab is hidden, and
 * `dispose()` frees the renderer, geometries, materials, textures and listeners.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CityLayers, OpsQuality } from '../ops/opsStore';
import { Buildings } from './buildings';
import { FLY_SECONDS, FOLLOW_DIRECTION, MAX_DISTANCE, MAX_POLAR, MIN_DISTANCE, REACH, TAN_V, VIEW_DIRECTION, easeOut, lockDistance, zoomedDistance, type CameraGoal } from './camera';
import { Effects } from './effects';
import { PAINT, disposeTree, ribbon } from './gfx';
import { CHIP_HEIGHT, STATION_LIFT, arrange, chipBelow, groupText, nameSpots, vehicleAt, type Label } from './labels';
import type { CityModel, UnitModel } from './model';
import { judgeFrame, frameGap, newPerf } from './perf';
import { placeUnit } from './place';
import { blending, newBlend, stepBlend, type BlendState } from './pose';
import { qualitySettings } from './quality';
import { buildTerrain, dashTexture } from './terrain';
import { Traffic } from './traffic';
import { LIGHT_BAR, VehicleKit } from './vehicles';
import { strokes, thin } from './ways';
import type { WorldPlan } from './world';

export interface SceneHooks {
  /** A person moved the camera to another place by hand: following stops. Turning and zooming do not stop it. */
  onUserCamera: () => void;
  /** A person clicked a vehicle, or something else (null). */
  onPick: (unit: string | null) => void;
  /** The graphics context is gone. */
  onProblem: (error: Error) => void;
  /** This computer draws slowly: the quality went down, or motion is limited to one frame a second. */
  onPerf: (change: { quality?: OpsQuality; crawl?: boolean }) => void;
}
export interface SceneOptions {
  /** The element that gets the canvas. It must have a size. */
  host: HTMLElement;
  /** The element whose children are the labels: see `place()`. */
  labels: HTMLElement;
  /** Holds the canvas and the labels and gets the mouse, so a drag that starts on a label moves the camera too. */
  stage: HTMLElement;
  plan: WorldPlan;
  quality: OpsQuality;
  hooks: SceneHooks;
}

interface UnitView {
  group: THREE.Group;
  lamps: THREE.Mesh[];
  /** On the ground under a vehicle that is on a trip or selected. */
  ring: THREE.Mesh;
  blend: BlendState;
  model: UnitModel;
  /** Metres, at its real size. */
  length: number;
  /** Its details stand below it: see `chipBelow`. */
  below: boolean;
  /** Null before it was drawn once. */
  parked: boolean | null;
  /** What is left of the way between the kerb and the lane, 1 to 0, so a vehicle pulls out and does not jump. */
  shift: number;
  shiftX: number;
  shiftZ: number;
  /** Where it was drawn last, in pixels, and its length there. Null when it is not in the picture. */
  seen: { x: number; y: number; px: number } | null;
}
export type DragMode = 'turn' | 'move';
interface Flight {
  seconds: number;
  p: THREE.Vector3;
  d: number;
  dir: THREE.Vector3;
  t: number;
  fromP: THREE.Vector3;
  fromO: THREE.Vector3;
}

/** A vehicle that matters is drawn at least this long, in pixels, until that is more than MAX_SCALE times its real size. */
const READABLE_PX = 58;
const MAX_SCALE = 3;
/** Under this length a vehicle cannot be recognised, and a badge stands in for it. */
const BADGE_PX = 20;
/** A press that moves less than this is a click. */
const CLICK_PX = 5;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export class CityScene {
  private readonly canvas = document.createElement('canvas');
  private renderer!: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(42, 1.6, 2, 42000);
  private controls!: OrbitControls;
  private readonly sun = new THREE.DirectionalLight('#fff1d8', 3.1);
  private sky!: THREE.Mesh;
  private buildings!: Buildings;
  private traffic!: Traffic;
  private effects!: Effects;
  private readonly kit = new VehicleKit();
  private readonly routes = new THREE.Group();
  private readonly dash = dashTexture();
  private readonly units = new Map<string, UnitView>();
  private resizer!: ResizeObserver;
  private model: CityModel | null = null;
  private layers: CityLayers = { routes: true, traffic: false, trees: true, names: true, stations: true };
  private follow: string | null = null;
  /** The distance follows the route of the followed vehicle, so all of it stays in the picture. Ends when a person zooms. */
  private whole = false;
  /** Pixels that the View panel covers at the left or at the top, and what stands at the bottom. */
  private insets = { left: 0, top: 0, bottom: 0 };
  /** The person has turned the camera: views keep that direction until the next "Whole city". */
  private turned = false;
  /** The next change of the target comes from the wheel, not from moving the view. */
  private wheeled = false;
  /** What the last frame looked at, and from where: a difference is the hand of the person. */
  private readonly wasTarget = new THREE.Vector3();
  private readonly wasFacing = new THREE.Vector3();
  private wasDistance = 0;
  private press: { x: number; y: number; moved: boolean } | null = null;
  private fly: Flight | null = null;
  private reduced = false;
  private running = false;
  private disposed = false;
  /** No frame is drawn before `start()`, so the first one already shows the model and the camera of the view. */
  private armed = false;
  private raf = 0;
  private last = 0;
  private clock = 0;
  private width = 0;
  private height = 0;
  private cameraBusy = false;
  private routesKey = '';
  private trafficPlaced = false;
  private tick = 0;
  private shadowDirty = true;
  private shadowAt = new THREE.Vector3(1e9, 0, 0);
  private shadowReach = 0;
  private quality!: OpsQuality;
  private perf = newPerf();
  /** False when the person chose the quality by hand. */
  private mayLower = true;
  /** Frames that are not judged: the first ones build the shaders, on a fast computer too. */
  private warmUp = 3;

  private readonly o: SceneOptions;

  constructor(options: SceneOptions) {
    this.o = options;
    try {
      this.build(options);
    } catch (error) {
      this.dispose(); // do not leak a context for every "Try again"
      throw error;
    }
  }

  private build(o: SceneOptions) {
    const canvas = this.canvas;
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', '3D city view. Arrow keys move the camera. Shift and arrow keys turn it. Plus and minus zoom.');
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    const R = this.renderer;
    R.shadowMap.type = THREE.PCFShadowMap;
    R.shadowMap.autoUpdate = false;
    R.toneMapping = THREE.ACESFilmicToneMapping;
    R.toneMappingExposure = 0.92;
    this.scene.fog = new THREE.Fog('#cfdae1', 900, 13500);
    this.scene.add(new THREE.HemisphereLight('#cfe3f5', '#a3957a', 1.55), this.sun, this.sun.target);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.6;

    this.controls = new OrbitControls(this.camera, o.stage);
    // Moving the view slides over the ground. The wheel zooms to the place under the cursor.
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.09, maxPolarAngle: MAX_POLAR, minDistance: MIN_DISTANCE, maxDistance: MAX_DISTANCE, screenSpacePanning: false, zoomToCursor: true });
    this.controls.addEventListener('start', this.onStart);
    this.controls.addEventListener('change', this.request);
    this.controls.addEventListener('end', this.request);
    this.camera.position.set(500, 700, 900);

    this.sky = buildTerrain(this.scene);
    this.buildings = new Buildings(this.scene, o.plan);
    this.traffic = new Traffic(this.kit);
    this.traffic.group.visible = false;
    this.effects = new Effects(this.kit);
    this.scene.add(this.traffic.group, this.effects.group, this.routes);

    o.host.appendChild(canvas);
    this.resizer = new ResizeObserver(() => {
      this.resize();
      this.request();
    });
    this.resizer.observe(o.host);
    document.addEventListener('visibilitychange', this.onVisibility);
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('keydown', this.onKey);
    o.stage.addEventListener('pointerdown', this.onPress);
    o.stage.addEventListener('pointermove', this.onMove);
    o.stage.addEventListener('wheel', this.onWheel, { capture: true, passive: true });
    o.stage.addEventListener('click', this.onClick, true);
    this.applyQuality(o.quality);
  }

  // ---------------------------------------------------------------- what the view tells the scene

  setModel(model: CityModel) {
    this.model = model;
    const ids = new Set(model.units.map((u) => u.id));
    for (const [id, view] of this.units) {
      if (ids.has(id)) continue;
      this.scene.remove(view.group);
      disposeTree(view.group);
      this.units.delete(id);
    }
    for (const unit of model.units) {
      const view = this.units.get(unit.id) ?? this.makeUnit(unit);
      view.model = unit;
    }
    if (this.effects.sync(model.pins)) this.shadowDirty = true;
    if (this.buildings.setClear(model.clearings)) this.shadowDirty = true;
    this.request();
  }

  /** The view has given the scene its model, layers, motion and camera: it may draw now. */
  start() {
    this.armed = true;
    this.request();
  }

  setLayers(layers: CityLayers) {
    this.layers = layers;
    this.request();
  }

  /** A quality that the person chose. The judgement of the speed starts again. */
  setQuality(quality: OpsQuality) {
    if (quality === this.quality) return;
    this.perf = newPerf();
    this.controls.enableDamping = true;
    this.applyQuality(quality);
  }

  /** False when the person chose the quality by hand: it is not lowered by itself. */
  setAutoQuality(allowed: boolean) {
    this.mayLower = allowed;
  }

  /** Size of the canvas in pixels. */
  size() {
    return { width: this.width, height: this.height };
  }

  /** `reduced`: the person asked for less motion. `running`: the simulation clock runs. */
  setMotion(reduced: boolean, running: boolean) {
    this.reduced = reduced;
    this.running = running;
    this.request();
  }

  /** `whole`: the camera stays as far away as the whole route of the vehicle needs, until a person zooms. */
  setFollow(id: string | null, whole = false) {
    this.follow = id;
    this.whole = whole && !!id;
    this.controls.zoomToCursor = !id; // a vehicle that is followed stays in the middle
    this.request();
  }

  /** What the View panel and the bars at the bottom cover, in pixels. */
  setInsets(left: number, top: number, bottom: number) {
    this.insets = { left, top, bottom };
    this.request();
  }

  /** The distance that shows the whole route of the followed vehicle, and the other ways, from `dir`. Null when nothing asks for that. */
  private routeDistance(dir: THREE.Vector3): number | null {
    const view = this.whole && this.follow ? this.units.get(this.follow) : undefined;
    const track = view?.model.track;
    if (!view || !track || !this.width) return null;
    const { point, incident, others } = view.model;
    const at = view.parked === null ? { x: point.x * 1000, z: point.z * 1000 } : view.group.position; // null: not drawn yet
    const pin = this.model?.pins.find((one) => one.id === incident);
    const places = [track.path, ...others.map((way) => way.points), pin ? [pin] : []].flat();
    const { left, top, bottom } = this.insets;
    return lockDistance(at, places, dir, { width: this.width, height: this.height, insetLeft: left, insetTop: top, insetBottom: bottom, margin: 56 });
  }

  /**
   * Flies to a view. `home` turns the camera back to the usual direction; otherwise it keeps the direction that
   * the person gave it. `follow`: the view is that of a vehicle.
   */
  goTo(goal: CameraGoal, { instant = false, home = false, follow = false } = {}) {
    if (home) this.turned = false;
    this.settle();
    const dir = this.turned ? this.direction() : new THREE.Vector3(...(follow ? FOLLOW_DIRECTION : VIEW_DIRECTION)).normalize();
    this.flyTo(new THREE.Vector3(goal.x, 0, goal.z), this.routeDistance(dir) ?? goal.distance, dir, FLY_SECONDS, instant);
  }

  /** Moves the camera nearer (factor < 1) or farther (factor > 1) from what it looks at. */
  zoomBy(factor: number) {
    this.whole = false;
    const { p, d, dir } = this.heading();
    this.flyTo(p, zoomedDistance(d, factor), dir, 0.3);
  }

  /** Turns the camera around what it looks at, and up or down, in radians. */
  turnBy(angle: number, tilt = 0) {
    const { p, d, dir } = this.heading();
    const s = new THREE.Spherical().setFromVector3(dir);
    s.theta += angle;
    s.phi = clamp(s.phi + tilt, 0.02, MAX_POLAR);
    this.turned = true;
    this.flyTo(p, d, new THREE.Vector3().setFromSpherical(s), 0.35);
  }

  /** What the left button and one finger do. The right button and two fingers do the other. */
  setDrag(mode: DragMode) {
    const { ROTATE, PAN, DOLLY } = THREE.MOUSE;
    this.controls.mouseButtons = mode === 'turn' ? { LEFT: ROTATE, MIDDLE: DOLLY, RIGHT: PAN } : { LEFT: PAN, MIDDLE: DOLLY, RIGHT: ROTATE };
    this.controls.touches = mode === 'turn' ? { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN } : { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
  }

  private direction() {
    return this.camera.position.clone().sub(this.controls.target).normalize();
  }

  /** The view that the camera has, or the one that it is flying to. */
  private heading() {
    if (this.fly) return { p: this.fly.p, d: this.fly.d, dir: this.fly.dir };
    return { p: this.controls.target.clone(), d: this.camera.position.distanceTo(this.controls.target), dir: this.direction() };
  }

  /** Jumps when `instant`, when motion is reduced, or when a flight would take this computer many seconds. */
  private flyTo(p: THREE.Vector3, d: number, dir: THREE.Vector3, seconds: number, instant = false) {
    if (instant || this.reduced || this.perf.crawl) {
      this.controls.target.copy(p);
      this.camera.position.copy(p).addScaledVector(dir, d);
      this.fly = null;
      this.mark();
    } else this.fly = { p, d, dir, seconds, t: 0, fromP: this.controls.target.clone(), fromO: this.camera.position.clone().sub(this.controls.target) };
    this.request();
  }

  private mark() {
    this.wasTarget.copy(this.controls.target);
    this.wasFacing.copy(this.direction());
    this.wasDistance = this.camera.position.distanceTo(this.controls.target);
  }

  /** The distance is not the one of `distance` any more: the wheel or two fingers have changed it. */
  private zoomedFrom(distance: number) {
    return Math.abs(this.camera.position.distanceTo(this.controls.target) - distance) > distance * 1e-6;
  }

  /** Ends the gliding stop of the last drag, so it does not push the next view. */
  private settle() {
    const { controls, camera } = this;
    const p = camera.position.clone();
    const t = controls.target.clone();
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = damping;
    camera.position.copy(p);
    controls.target.copy(t);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizer?.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('keydown', this.onKey);
    this.o.stage.removeEventListener('pointerdown', this.onPress);
    this.o.stage.removeEventListener('pointermove', this.onMove);
    this.o.stage.removeEventListener('wheel', this.onWheel, true);
    this.o.stage.removeEventListener('click', this.onClick, true);
    this.controls?.removeEventListener('start', this.onStart);
    this.controls?.removeEventListener('change', this.request);
    this.controls?.removeEventListener('end', this.request);
    this.controls?.dispose();
    this.sun.shadow.map?.dispose();
    this.effects?.dispose();
    disposeTree(this.scene);
    this.scene.clear();
    this.kit.dispose();
    this.dash.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.canvas.remove();
  }

  // ---------------------------------------------------------------- frames

  /** Asks for one frame. Does nothing while a frame is waiting, the tab is hidden or the scene is gone. */
  readonly request = () => {
    if (this.raf || this.disposed || !this.armed || document.hidden) return;
    this.raf = requestAnimationFrame(this.frame);
  };

  private readonly frame = (now: number) => {
    this.raf = 0;
    if (this.disposed || document.hidden) return;
    // Only small motion to show: 30 frames a second are enough, one a second on a computer that cannot keep up.
    if (this.last && !this.cameraBusy && now - this.last < frameGap(this.perf.crawl, false)) {
      this.request();
      return;
    }
    this.judgeSpeed(now);
    const dt = this.last ? clamp((now - this.last) / 1000, 0, 0.1) : 0.016;
    this.last = now;
    const busy = this.update(dt);
    this.renderer.render(this.scene, this.camera);
    this.place();
    if (busy) this.request();
    else this.last = 0;
  };

  /** The time between two frames that follow each other tells how fast this computer draws. */
  private judgeSpeed(now: number) {
    if (!this.last || (this.perf.crawl && !this.cameraBusy) || this.warmUp-- > 0) return;
    const crawl = this.perf.crawl;
    const { lower } = judgeFrame(this.perf, now - this.last, this.quality, this.mayLower);
    if (lower) {
      this.applyQuality(lower);
      this.o.hooks.onPerf({ quality: lower });
    }
    if (this.perf.crawl !== crawl) {
      // Every frame of a flight or of a gliding stop costs too much here: end the flight, and stop where the hand stops.
      if (this.fly) this.fly.t = 1;
      this.controls.enableDamping = false;
      this.o.hooks.onPerf({ crawl: this.perf.crawl });
    }
  }

  private readonly onVisibility = () => {
    if (document.hidden) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.last = 0;
    } else this.request();
  };

  private readonly onStart = () => {
    this.fly = null;
    this.request();
  };

  /** The person moved the view to another place. */
  private leave() {
    this.follow = null;
    this.whole = false;
    this.controls.zoomToCursor = true;
    this.o.hooks.onUserCamera();
  }

  private readonly onPress = (event: PointerEvent) => {
    this.press = { x: event.clientX, y: event.clientY, moved: false };
    // The controls have taken the pointer. A button of a label needs it back to get its click.
    if (event.target instanceof Element && event.target.closest('button') && this.o.stage.hasPointerCapture(event.pointerId)) this.o.stage.releasePointerCapture(event.pointerId);
  };

  private readonly onMove = (event: PointerEvent) => {
    if (event.buttons) {
      if (this.press && Math.hypot(event.clientX - this.press.x, event.clientY - this.press.y) >= CLICK_PX) this.press.moved = true;
    } else this.o.stage.style.cursor = this.unitAt(event) ? 'pointer' : 'grab';
  };

  private readonly onWheel = () => {
    this.wheeled = true;
  };

  /** The end of a drag is not a click, neither on a label nor on a vehicle. */
  private readonly onClick = (event: MouseEvent) => {
    if (!event.detail) return; // Enter or Space on a label: no press of the mouse belongs to it
    const moved = this.press?.moved;
    this.press = null;
    if (moved) {
      event.stopPropagation();
      event.preventDefault();
      return;
    }
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    const unit = this.unitAt(event);
    if (button?.closest('.city-station') && unit) {
      // A vehicle that is drawn over a house is what the person points at, and not the house under it.
      event.stopPropagation();
      event.preventDefault();
      this.o.hooks.onPick(unit);
    } else if (!button) this.o.hooks.onPick(unit);
  };

  /** The vehicle under the mouse. */
  private unitAt(event: MouseEvent): string | null {
    const box = this.canvas.getBoundingClientRect();
    const units = [...this.units].map(([id, { seen, model }]) => ({ id, seen, onTrip: model.onTrip }));
    return vehicleAt(event.clientX - box.left, event.clientY - box.top, units);
  }

  private readonly onLost = (event: Event) => {
    event.preventDefault();
    this.o.hooks.onProblem(new Error('The graphics context was lost.'));
  };

  private readonly onKey = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const cam = this.camera.position;
    const tgt = this.controls.target;
    if (event.shiftKey && event.key.startsWith('Arrow')) {
      event.preventDefault();
      event.stopPropagation(); // the Presenter listens to the arrow keys too
      const turn = { ArrowLeft: [-0.26, 0], ArrowRight: [0.26, 0], ArrowUp: [0, -0.17], ArrowDown: [0, 0.17] }[event.key];
      if (turn) this.turnBy(turn[0], turn[1]);
      return;
    }
    const step = cam.distanceTo(tgt) * 0.1;
    const ahead = new THREE.Vector3(tgt.x - cam.x, 0, tgt.z - cam.z).normalize();
    const side = new THREE.Vector3(-ahead.z, 0, ahead.x);
    const move = new THREE.Vector3();
    switch (event.key) {
      case '+':
      case '=':
        this.zoomBy(0.8);
        break;
      case '-':
      case '_':
        this.zoomBy(1.25);
        break;
      case 'ArrowUp':
        move.copy(ahead);
        break;
      case 'ArrowDown':
        move.copy(ahead).negate();
        break;
      case 'ArrowRight':
        move.copy(side);
        break;
      case 'ArrowLeft':
        move.copy(side).negate();
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (move.lengthSq()) {
      this.fly = null;
      move.multiplyScalar(step);
      cam.add(move);
      tgt.add(move);
      this.mark();
      this.leave();
    }
    this.request();
  };

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.o.host;
    if (!w || !h) return;
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private applyQuality(quality: OpsQuality) {
    this.quality = quality;
    this.warmUp = 3;
    const s = qualitySettings(quality, window.devicePixelRatio || 1);
    const R = this.renderer;
    const switched = R.shadowMap.enabled !== s.shadows;
    R.setPixelRatio(s.pixelRatio);
    R.shadowMap.enabled = s.shadows;
    this.sun.castShadow = s.shadows;
    if (s.shadows && this.sun.shadow.mapSize.x !== s.shadowSize) {
      this.sun.shadow.mapSize.set(s.shadowSize, s.shadowSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    // Materials compile differently with and without shadows.
    if (switched)
      this.scene.traverse((obj) => {
        const m = (obj as THREE.Mesh).material;
        if (m) for (const one of Array.isArray(m) ? m : [m]) one.needsUpdate = true;
      });
    this.resize();
    this.shadowDirty = true;
    this.request();
  }

  // ---------------------------------------------------------------- the frame itself

  /** Moves everything one step. Returns true while another frame is needed. */
  private update(dt: number): boolean {
    const cam = this.camera;
    const tgt = this.controls.target;
    const still = this.reduced || !this.running; // no decorative motion
    let busy = false;
    let cameraMoved = false;
    // A unit outside the shadow area changes no shadow.
    const reachNow = Math.min(1500, Math.max(130, (cam.position.distanceTo(tgt) * 1.25)));
    this.tick++;
    let panned = this.wasTarget.distanceToSquared(tgt) > 1e-4;
    let turned = this.direction().dot(this.wasFacing) < 1 - 1e-9;
    if (this.zoomedFrom(this.wasDistance)) this.whole = false;
    if (!still) this.clock += dt;

    // Units: drawn between two server samples only. Nothing moves while the simulation is stopped.
    for (const view of this.units.values()) {
      const u = view.model;
      const g = view.group;
      const km = stepBlend(view.blend, this.reduced ? null : u.blend, this.running ? dt : 0) ?? u.km;
      if (this.running && blending(view.blend)) busy = true;
      // Far away a vehicle that matters is drawn larger than it is, so it can still be seen.
      const marked = u.onTrip || u.selected || u.followed;
      const scale = marked ? clamp(READABLE_PX / (view.length * this.pixels(cam.position.distanceTo(g.position))), 1, MAX_SCALE) : 1;
      const place = placeUnit(u, km, view.length * scale);
      if (view.parked !== place.parked) {
        view.shiftX = g.position.x - place.x;
        view.shiftZ = g.position.z - place.z;
        view.shift = view.parked === null || this.reduced || Math.hypot(view.shiftX, view.shiftZ) > 150 ? 0 : 1;
        view.parked = place.parked;
      }
      if (view.shift > 0) {
        view.shift = Math.max(0, view.shift - dt / 1.6);
        busy = true;
      }
      const ease = view.shift * view.shift * (3 - 2 * view.shift);
      const x = place.x + view.shiftX * ease;
      const z = place.z + view.shiftZ * ease;
      if (g.position.x !== x || g.position.z !== z) {
        g.position.set(x, 0, z);
        if (Math.hypot(x - tgt.x, z - tgt.z) < reachNow) this.shadowDirty = true;
      }
      g.scale.setScalar(scale);
      view.ring.visible = marked;
      (view.ring.material as THREE.MeshBasicMaterial).color.set(u.selected || u.followed ? '#22d3ee' : '#ffffff');
      let dh = place.heading - g.rotation.y;
      dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      const k = this.reduced ? 1 : Math.min(1, dt * 7);
      g.rotation.y += dh * k;
      if (Math.abs(dh * (1 - k)) > 0.005) busy = true;
      // Light bars flash only while the simulation runs, motion is not reduced and the unit is near the camera.
      // Otherwise they stay lit, and they do not keep the scene drawing.
      const flash = !still && cam.position.distanceTo(g.position) < 1500;
      const blink = Math.floor(this.clock * 3.2) % 2;
      view.lamps.forEach((lamp, i) => {
        (lamp.material as THREE.MeshStandardMaterial).emissiveIntensity = u.lights ? (flash ? (blink === i ? 1.1 : 0.05) : 0.6) : 0;
      });
      if (u.lights && flash) busy = true;
    }

    // The camera follows the unit that is followed.
    const followed = this.follow ? this.units.get(this.follow) : undefined;
    if (followed) {
      if (this.fly) {
        this.fly.p.copy(followed.group.position);
        this.fly.d = this.routeDistance(this.fly.dir) ?? this.fly.d;
      } else {
        const d = followed.group.position.clone().sub(tgt);
        if (d.lengthSq() > 0.01) {
          d.multiplyScalar(this.reduced ? 1 : 1 - Math.exp(-dt * 9));
          busy = true;
          tgt.add(d);
          cam.position.add(d);
          cameraMoved = true;
        }
        const now = cam.position.distanceTo(tgt);
        const wanted = this.routeDistance(this.direction()) ?? now;
        if (Math.abs(wanted - now) > now * 1e-3) {
          const k = this.reduced || this.perf.crawl ? 1 : 1 - Math.exp(-dt * 3);
          cam.position.sub(tgt).multiplyScalar((wanted / now) ** k).add(tgt);
          busy = cameraMoved = true;
        }
      }
    }
    if (this.fly) {
      const f = this.fly;
      f.t = Math.min(1, f.t + dt / f.seconds);
      const e = easeOut(f.t);
      const o = f.fromO.clone().normalize().lerp(f.dir, e).normalize().multiplyScalar(Math.exp(Math.log(f.fromO.length()) * (1 - e) + Math.log(f.d) * e));
      tgt.lerpVectors(f.fromP, f.p, e);
      cam.position.copy(tgt).add(o);
      if (f.t >= 1) this.fly = null;
      busy = cameraMoved = true;
    }
    const before = tgt.clone();
    const facing = this.direction();
    const distance = cam.position.distanceTo(tgt);
    if (this.controls.update()) busy = cameraMoved = true;
    if (this.zoomedFrom(distance)) this.whole = false;
    panned ||= before.distanceToSquared(tgt) > 1e-4;
    turned ||= this.direction().dot(facing) < 1 - 1e-9;
    if (turned) this.turned = true;
    if (panned && !this.wheeled) this.leave();
    this.wheeled = false;
    // The camera stays over the city.
    const out = new THREE.Vector3(clamp(tgt.x, -REACH, REACH) - tgt.x, -tgt.y, clamp(tgt.z, -REACH, REACH) - tgt.z);
    tgt.add(out);
    cam.position.add(out);
    this.mark();
    this.cameraBusy = cameraMoved;

    const dist = cam.position.distanceTo(tgt);
    cam.near = Math.max(1, dist / 260);
    cam.updateProjectionMatrix();
    const fog = this.scene.fog as THREE.Fog;
    fog.near = 700 + dist * 0.9;
    fog.far = 9500 + dist * 1.6;
    this.sky.position.set(cam.position.x, 0, cam.position.z);
    this.buildings.cull(cam.position);
    this.buildings.trees.visible = this.layers.trees;
    this.routes.visible = this.layers.routes;
    this.traffic.group.visible = this.layers.traffic;

    if (this.layers.traffic && dist < 5200) {
      if (!still) {
        this.traffic.step(dt);
        busy = true;
        if (dist < 700 && this.tick % 2 === 0) this.shadowDirty = true;
      } else if (!this.trafficPlaced) {
        this.traffic.step(0);
        this.trafficPlaced = true;
      }
    }
    this.drawRoutes(dist);
    // Flames and smoke move only while a fire is near the camera.
    this.effects.animate(still ? null : this.clock);
    if (!still && this.effects.fires.some((f) => f.distanceTo(cam.position) < 2500)) busy = true;

    if (this.renderer.shadowMap.enabled) {
      // Shadows follow the view. Refresh when it moves, or when something under it moved.
      const reach = Math.min(1500, Math.max(130, dist * 1.25));
      if (this.shadowAt.distanceTo(tgt) > reach * 0.12 || Math.abs(this.shadowReach - reach) > reach * 0.15 || this.shadowDirty) {
        this.shadowAt.copy(tgt);
        this.shadowReach = reach;
        this.shadowDirty = false;
        const sc = this.sun.shadow.camera;
        sc.left = sc.bottom = -reach;
        sc.right = sc.top = reach;
        sc.near = 10;
        sc.far = 5200;
        sc.updateProjectionMatrix();
        this.sun.target.position.copy(tgt);
        this.sun.position.copy(tgt).add(new THREE.Vector3(-1250, 2050, 900));
        this.sun.target.updateMatrixWorld();
        this.renderer.shadowMap.needsUpdate = true;
      }
    }
    return busy;
  }

  private makeUnit(unit: UnitModel): UnitView {
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.kit.geometry(unit.type), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.08 }));
    body.castShadow = true;
    group.add(body);
    const [y, z] = LIGHT_BAR[unit.type] ?? [2, 0];
    const lamps = (
      [
        ['#d8433a', -0.36],
        ['#3e7fe0', 0.36],
      ] as const
    ).map(([color, x]) => {
      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.62, 0.17, 0.3).translate(x, y, z),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0, roughness: 0.3 }),
      );
      group.add(lamp);
      return lamp;
    });
    const length = this.kit.length(unit.type);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(length * 0.68, length * 0.8, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#ffffff', opacity: 0.9, depthTest: false, depthWrite: false, ...PAINT }),
    );
    ring.renderOrder = -38;
    group.add(ring);
    this.scene.add(group);
    const view: UnitView = { group, lamps, ring, blend: newBlend(), model: unit, length, below: false, parked: null, shift: 0, shiftX: 0, shiftZ: 0, seen: null };
    this.units.set(unit.id, view);
    return view;
  }

  /** Routes are rebuilt only when they or the distance class of the camera change. */
  private drawRoutes(dist: number) {
    const far = dist < 450 ? 0.6 : dist < 1100 ? 2.4 : dist < 2600 ? 5 : dist < 6000 ? 11 : dist < 12000 ? 22 : 40;
    const list = this.model?.routes ?? [];
    const key =
      far +
      list
        .map((r) => {
          const ends = [r.points[0], r.points[r.points.length - 1]].map((p) => `${p.x},${p.z}`);
          return [r.unit, r.emphasised, r.sketch, r.points.length, ...ends, r.traffic.join(''), ...r.others.map((way) => way.points.length + '/' + way.traffic.join(''))].join(':');
        })
        .join('|');
    if (key === this.routesKey) return;
    this.routesKey = key;
    disposeTree(this.routes);
    this.routes.clear();
    strokes(list).forEach(({ color, opacity, width, sketch, lines }, i) => {
      const material = new THREE.MeshBasicMaterial({
        color,
        opacity,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        ...(far > 1 ? { transparent: true } : PAINT),
      });
      // A route that was only sketched on the street data is dashed.
      if (sketch) {
        material.alphaMap = this.dash;
        material.transparent = true;
      }
      const wide = width * far;
      const mesh = new THREE.Mesh(ribbon(lines.map((line) => thin(line, wide / 2000).map((p) => [p.x * 1000, p.z * 1000])), wide), material);
      // One order for each line. With the same order three.js sorts them by the middle of their shapes, and a white edge can cover its line.
      mesh.renderOrder = -39 + i / 1000;
      this.routes.add(mesh);
    });
  }

  /** Pixels for one metre at a distance from the camera. */
  private pixels(distance: number) {
    return this.height / (2 * TAN_V * Math.max(1, distance));
  }

  /**
   * Puts the labels of the view over the canvas. Each child of the label element has `data-kind`, `data-rank`
   * (a lower one is more important) and a place: `data-unit`, or `data-x`, `data-z` (km) and `data-y` (m), or
   * `data-spots`: places on the ground in km, "x,z x,z", the best first. A station has its words in `data-text`.
   */
  private place() {
    const v = new THREE.Vector3();
    const cam = this.camera.position;
    /** Where `v` is in the picture, in pixels. */
    const onScreen = () => {
      v.project(this.camera);
      return v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 ? { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height } : null;
    };
    for (const view of this.units.values()) {
      const { position, scale } = view.group;
      const px = view.length * scale.x * this.pixels(cam.distanceTo(position));
      v.set(position.x, 1.5 * scale.x, position.z);
      const at = onScreen();
      view.seen = at && { ...at, px };
    }
    const shown: Label[] = [];
    for (const el of this.o.labels.children as unknown as HTMLElement[]) {
      const { unit, kind, rank, spots } = el.dataset;
      let at: { x: number; y: number } | null = null;
      let more: { x: number; y: number }[] = [];
      if (unit) {
        const seen = this.units.get(unit)?.seen;
        if (seen && kind === 'badge' && seen.px >= BADGE_PX) {
          // The vehicle itself can be recognised. Its badge is only for the keyboard and for screen readers: see city.css.
          el.style.visibility = 'visible';
          el.style.transform = `translate(${seen.x}px,${seen.y}px)`;
          el.dataset.look = 'ghost';
          continue;
        }
        if (seen) at = { x: seen.x, y: seen.y };
        if (at && kind === 'chip') {
          const view = this.units.get(unit)!;
          const end = view.model.track?.path.at(-1);
          if (end) v.set(end.x * 1000, 0, end.z * 1000).project(this.camera);
          view.below = chipBelow(view.below, at, end && v.z < 1 ? { y: ((1 - v.y) / 2) * this.height } : null);
          const away = Math.max(16, seen!.px * 0.45);
          const under = at.y + away + CHIP_HEIGHT;
          at.y = view.below && under < this.height - this.insets.bottom ? under : at.y - away;
        }
      } else if (spots) {
        const { left, top, bottom } = this.insets;
        const inside = spots.split(' ').flatMap((spot) => {
          const [x, z] = spot.split(',');
          v.set(+x * 1000, 0, +z * 1000);
          const p = onScreen();
          // The whole label is in the picture, and not under the panel or the bars.
          return p && p.x > left + 80 && p.x < this.width - 80 && p.y > top + 24 && p.y < this.height - bottom - 24 ? [p] : [];
        });
        [at = null, ...more] = inside;
      } else {
        v.set(+el.dataset.x! * 1000, +(el.dataset.y ?? 0), +el.dataset.z! * 1000);
        if (v.distanceTo(cam) < +(el.dataset.max || 1e9)) at = onScreen();
        if (at && kind === 'station') at.y -= STATION_LIFT;
        if (at && kind === 'name') more = nameSpots(at);
      }
      if (at) shown.push({ el, kind: kind as Label['kind'], rank: +(rank ?? 9), ...at, spots: more });
      else el.style.visibility = 'hidden';
    }
    for (const { label, look, x, y, group } of arrange(shown)) {
      const { el } = label;
      el.style.visibility = look === 'hidden' ? 'hidden' : 'visible';
      if (el.dataset.look !== look) el.dataset.look = look;
      el.style.transform = `translate(${x}px,${y}px)`;
      if (group) {
        // City.css writes the number over the house, and the tooltip names every station of the group.
        const count = group.length > 1 ? String(group.length) : '';
        if (el.dataset.count !== count) el.dataset.count = count;
        const texts = group.map((one) => one.el.dataset.text ?? '');
        const title = texts.join('\n');
        if (el.title !== title) el.title = title;
        // The button that is seen speaks for all of them, and speaks for its own station again when it is alone.
        const button = el.querySelector('button');
        const words = groupText(texts);
        if (button && button.getAttribute('aria-label') !== words) button.setAttribute('aria-label', words);
      }
    }
  }
}
