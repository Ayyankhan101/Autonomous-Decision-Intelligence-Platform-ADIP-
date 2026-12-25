/**
 * The daytime 3D city (plain three.js). It draws what `buildCityModel` says and nothing else.
 *
 * It draws only when something changes: a frame is requested by a new model, a camera move, a resize or
 * a motion that is still going. An idle scene costs nothing. It pauses while the tab is hidden, and
 * `dispose()` frees the renderer, geometries, materials, textures and listeners.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { pointAlong } from '../ops/opsRouter';
import type { CityLayers, OpsQuality } from '../ops/opsStore';
import { Buildings } from './buildings';
import { FLY_SECONDS, MAX_DISTANCE, MIN_DISTANCE, VIEW_DIRECTION, easeOut, zoomedDistance, type CameraGoal } from './camera';
import { Effects } from './effects';
import { PAINT, disposeTree, ribbon } from './gfx';
import type { CityModel, UnitModel } from './model';
import { judgeFrame, frameGap, newPerf } from './perf';
import { placeUnit } from './place';
import { blending, newBlend, stepBlend, type BlendState } from './pose';
import { qualitySettings } from './quality';
import { buildTerrain, dashTexture } from './terrain';
import { Traffic } from './traffic';
import { LIGHT_BAR, VehicleKit } from './vehicles';
import type { WorldPlan } from './world';

export interface SceneHooks {
  /** A person moved the camera by hand: following stops. */
  onUserCamera: () => void;
  /** The graphics context is gone. */
  onProblem: (error: Error) => void;
  /** This computer draws slowly: the quality went down, or motion is limited to one frame a second. */
  onPerf: (change: { quality?: OpsQuality; crawl?: boolean }) => void;
}
export interface SceneOptions {
  /** The element that gets the canvas. It must have a size. */
  host: HTMLElement;
  /** The element whose children are the labels. Each child has data-x, data-y, data-z (km, km, m) or data-unit. */
  labels: HTMLElement;
  plan: WorldPlan;
  quality: OpsQuality;
  hooks: SceneHooks;
}

interface UnitView {
  group: THREE.Group;
  lamps: THREE.Mesh[];
  blend: BlendState;
  model: UnitModel;
}
interface Flight {
  p: THREE.Vector3;
  d: number;
  dir: THREE.Vector3;
  t: number;
  fromP: THREE.Vector3;
  fromO: THREE.Vector3;
}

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
  private layers: CityLayers = { routes: true, traffic: false, trees: true, names: true };
  private follow: string | null = null;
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
    canvas.setAttribute('aria-label', '3D city view. Arrow keys move the camera. Plus and minus zoom.');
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

    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.09, maxPolarAngle: 1.45, minDistance: MIN_DISTANCE, maxDistance: MAX_DISTANCE, zoomToCursor: false });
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

  setFollow(id: string | null) {
    this.follow = id;
    this.request();
  }

  /** Flies to a view, or jumps when `instant`, when motion is reduced, or when a flight would take this computer many seconds. */
  goTo(goal: CameraGoal, instant = false) {
    const to = new THREE.Vector3(goal.x, 0, goal.z);
    const dir = new THREE.Vector3(...VIEW_DIRECTION).normalize();
    if (instant || this.reduced || this.perf.crawl) {
      this.controls.target.copy(to);
      this.camera.position.copy(to).addScaledVector(dir, goal.distance);
      this.fly = null;
    } else {
      this.fly = { p: to, d: goal.distance, dir, t: 0, fromP: this.controls.target.clone(), fromO: this.camera.position.clone().sub(this.controls.target) };
    }
    this.request();
  }

  /** Moves the camera nearer (factor < 1) or farther (factor > 1) from what it looks at. */
  zoomBy(factor: number) {
    this.fly = null;
    this.follow = null;
    this.o.hooks.onUserCamera();
    const o = this.camera.position.clone().sub(this.controls.target);
    o.setLength(zoomedDistance(o.length(), factor));
    this.camera.position.copy(this.controls.target).add(o);
    this.request();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizer?.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('keydown', this.onKey);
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
    if (!this.last || (this.perf.crawl && !this.cameraBusy)) return;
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
    this.follow = null;
    this.o.hooks.onUserCamera();
    this.request();
  };

  private readonly onLost = (event: Event) => {
    event.preventDefault();
    this.o.hooks.onProblem(new Error('The graphics context was lost.'));
  };

  private readonly onKey = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const cam = this.camera.position;
    const tgt = this.controls.target;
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
    event.stopPropagation(); // the Presenter listens to the arrow keys too
    this.fly = null;
    this.follow = null;
    this.o.hooks.onUserCamera();
    if (move.lengthSq()) {
      move.multiplyScalar(step);
      cam.add(move);
      tgt.add(move);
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
    if (!still) this.clock += dt;

    // Units: drawn between two server samples only. Nothing moves while the simulation is stopped.
    for (const view of this.units.values()) {
      const u = view.model;
      let point = u.point;
      if (u.blend && !this.reduced && this.running) {
        const distance = stepBlend(view.blend, u.blend, dt);
        if (distance !== null) {
          const p = pointAlong(u.blend.track, distance);
          point = { x: p.x, z: p.z, heading: p.heading };
        }
      } else stepBlend(view.blend, null, dt);
      if (blending(view.blend)) busy = true;
      const place = placeUnit(point, u);
      const g = view.group;
      if (g.position.x !== place.x || g.position.z !== place.z) {
        g.position.set(place.x, 0, place.z);
        if (Math.hypot(place.x - tgt.x, place.z - tgt.z) < reachNow) this.shadowDirty = true;
      }
      // Far away a vehicle on a trip is drawn larger, so it can still be found.
      g.scale.setScalar(u.onTrip ? clamp(cam.position.distanceTo(g.position) / 210, 1, 2.6) : 1);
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
      if (this.fly) this.fly.p.copy(followed.group.position);
      else {
        const d = followed.group.position.clone().sub(tgt);
        if (d.lengthSq() > 1e-6) {
          tgt.add(d);
          cam.position.add(d);
          cameraMoved = true;
        }
      }
    }
    if (this.fly) {
      const f = this.fly;
      f.t = Math.min(1, f.t + dt / FLY_SECONDS);
      const e = easeOut(f.t);
      const o = f.fromO.clone().normalize().lerp(f.dir, e).normalize().multiplyScalar(Math.exp(Math.log(f.fromO.length()) * (1 - e) + Math.log(f.d) * e));
      tgt.lerpVectors(f.fromP, f.p, e);
      cam.position.copy(tgt).add(o);
      if (f.t >= 1) this.fly = null;
      busy = cameraMoved = true;
    }
    if (this.controls.update()) busy = cameraMoved = true;
    tgt.y = Math.max(0, tgt.y);
    cam.position.y = Math.max(5, cam.position.y);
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
    this.scene.add(group);
    const view: UnitView = { group, lamps, blend: newBlend(), model: unit };
    this.units.set(unit.id, view);
    return view;
  }

  /** Routes are rebuilt only when they or the distance class of the camera change. */
  private drawRoutes(dist: number) {
    const far = dist < 450 ? 1 : dist < 1100 ? 2.4 : dist < 2600 ? 5 : 11;
    const list = this.model?.routes ?? [];
    const key =
      far +
      list.map((r) => `${r.unit}:${r.emphasised}:${r.sketch}:${r.points.length}:${r.points[0].x},${r.points[0].z}:${r.points[r.points.length - 1].x},${r.points[r.points.length - 1].z}`).join('|');
    if (key === this.routesKey) return;
    this.routesKey = key;
    disposeTree(this.routes);
    this.routes.clear();
    for (const r of list) {
      const pts = r.points.map((p) => [p.x * 1000, p.z * 1000]);
      const on = r.emphasised;
      for (const [w, color, opacity] of [[on ? 5 : 4, '#ffffff', 0.9], [on ? 3.4 : 2.6, on ? '#3d78c4' : '#6d92bd', 1]] as const) {
        const material = new THREE.MeshBasicMaterial({
          color,
          opacity,
          depthTest: false,
          depthWrite: false,
          side: THREE.DoubleSide,
          ...(far > 1 ? { transparent: true } : PAINT),
        });
        // A route that was only sketched on the street data is dashed.
        if (r.sketch) {
          material.alphaMap = this.dash;
          material.transparent = true;
        }
        const mesh = new THREE.Mesh(ribbon([pts], w * far), material);
        mesh.renderOrder = -39;
        this.routes.add(mesh);
      }
    }
  }

  /** Puts the labels of the view over the canvas. */
  private place() {
    const v = new THREE.Vector3();
    const cam = this.camera.position;
    for (const el of this.o.labels.children as unknown as HTMLElement[]) {
      const unit = el.dataset.unit;
      if (unit) {
        const view = this.units.get(unit);
        if (!view) {
          el.style.visibility = 'hidden';
          continue;
        }
        v.set(view.group.position.x, 7 * view.group.scale.x, view.group.position.z);
      } else v.set(+el.dataset.x! * 1000, +(el.dataset.y ?? 0), +el.dataset.z! * 1000);
      const far = v.distanceTo(cam);
      v.project(this.camera);
      const ok = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 && far < +(el.dataset.max || 1e9) && far > +(el.dataset.min || 0);
      el.style.visibility = ok ? 'visible' : 'hidden';
      if (ok) el.style.transform = `translate(${((v.x + 1) / 2) * this.width}px,${((1 - v.y) / 2) * this.height}px)`;
    }
  }
}
