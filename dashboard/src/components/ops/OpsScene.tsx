/**
 * City Ops 3D scene (D.3). R3F, orthographic iso rig.
 * Streets from data/peshawarRoads.ts merged into 4 single-draw layers;
 * units run street routes (opsRouter); pins spin with HOLD/CONTENTION rings;
 * clusters at low zoom; no postprocessing; DPR clamped by Canvas owner.
 * StateCapture keeps the R3F root state in a module ref for imperative
 * re-framing (export/deep-link needs).
 */
import { useMemo, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Html, Line, ContactShadows } from '@react-three/drei';
import { PESHAWAR_ROADS, ROAD_WIDTH, type RoadCls } from '../../data/peshawarRoads';
import type { DecisionState, IncidentRecord, Resource } from '../../types/api';
import { mixHex, THEMES } from './opsTheme';
import { useOpsStore } from './opsStore';
import {
  entityPos,
  LIFECYCLE_STAGES,
  lifecycleIndex,
  PRIORITY_META,
  RESOURCE_STATUS_META,
  RESOURCE_TYPE_LABEL,
  INCIDENT_TYPE_LABEL,
  decisionStateMeta,
  zoneCentroidXZ,
  type OpsSnapshot,
} from './opsData';
import { routeAlongRoads, finalize, pointAlong, type Finalized } from './opsRouter';
import { currentDecisions } from '../../lib/decisions';
import { approachZoom, useReducedMotion } from './opsSceneUtil';

// ---------------------------------------------------------------- helpers

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- IsoRig

const ZONES = ['central', 'north', 'south', 'east', 'west'] as const;

const _target = new THREE.Vector3();
const _desired = new THREE.Vector3();

function desiredTarget(st: ReturnType<typeof useOpsStore.getState>): THREE.Vector3 {
  if (st.focusPoint) return _desired.set(st.focusPoint.x, 0, st.focusPoint.z);
  if (st.zoneFocus) {
    const c = zoneCentroidXZ(st.zoneFocus);
    return _desired.set(c.x, 0, c.z);
  }
  return _desired.set(0, 0, 0);
}

function focusKey(st: ReturnType<typeof useOpsStore.getState>): string {
  if (st.focusPoint) return `p:${st.focusPoint.x.toFixed(2)}:${st.focusPoint.z.toFixed(2)}`;
  if (st.zoneFocus) return `z:${st.zoneFocus}`;
  return 'o';
}

/** drei <Html> pinned to the owner-controlled overlay in OpsView, so label DOM is
 * attached once to a stable element and torn down cleanly when the view unmounts. */
function OpsHtml(props: ComponentProps<typeof Html>) {
  const host = useOpsStore((s) => s.htmlHost);
  const portal = useMemo(() => ({ current: host }), [host]);
  if (!host) return null;
  // nowrap: the label wrapper is absolutely positioned (zero intrinsic width), so
  // without it every space becomes a line break
  return (
    <Html
      {...props}
      style={{ whiteSpace: 'nowrap', ...props.style }}
      portal={portal as RefObject<HTMLElement>}
    />
  );
}

function IsoRig() {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as
    | { target: THREE.Vector3; update: () => void }
    | null;
  const zoomGoal = useRef(56);
  const lastCamZoom = useRef(56);
  const lastKey = useRef('\u0000init');
  const tweenZoom = useRef(false);
  const tweenTarget = useRef(false);

  useFrame((_, dtRaw) => {
    const st = useOpsStore.getState();
    const dt = Math.min(0.05, dtRaw);

    // zoom: lerp only while the store zoom differs from the applied one, so a
    // manual OrbitControls dolly is never fought
    if (Math.abs(st.zoom - zoomGoal.current) > 0.001) {
      zoomGoal.current = st.zoom;
      tweenZoom.current = true;
    }
    if (tweenZoom.current) {
      // helper keeps the idiomatic camera writes out of the component body
      tweenZoom.current = approachZoom(camera as THREE.OrthographicCamera, zoomGoal.current, dt);
    } else {
      // Manual wheel/pinch dolly: once the camera settles, publish its zoom so the
      // store (cluster threshold, +/- buttons) matches what is on screen.
      const camZoom = (camera as THREE.OrthographicCamera).zoom;
      if (Math.abs(camZoom - lastCamZoom.current) < 0.01 && Math.abs(camZoom - st.zoom) > 0.5) {
        zoomGoal.current = camZoom;
        useOpsStore.setState({ zoom: camZoom });
      }
      lastCamZoom.current = camZoom;
    }

    // target: tween only while a focus change is settling (pan stays manual)
    const key = focusKey(st);
    if (key !== lastKey.current) {
      lastKey.current = key;
      tweenTarget.current = true;
    }
    if (controls && tweenTarget.current && controls.target) {
      const d = desiredTarget(st);
      _target.copy(controls.target);
      const k = 1 - Math.exp(-4.5 * dt);
      _target.lerp(d, k);
      if (_target.distanceTo(d) < 0.02) {
        _target.copy(d);
        tweenTarget.current = false;
      }
      controls.target.copy(_target);
      controls.update();
    }
  });
  return null;
}

// ---------------------------------------------------------------- roads

interface RibbonGeo {
  geometry: THREE.BufferGeometry;
  count: number;
}

/**
 * Merge selected ways into one geometry with up-facing winding enforced per
 * way (sign of the segment cross-product checks out by construction; zero-
 * length segments are skipped so the normal can never flip).
 */
function buildRibbonLayer(
  pick: (cls: RoadCls) => boolean,
  widthOf: (cls: RoadCls) => number,
): RibbonGeo | null {
  const pos: number[] = [];
  const idx: number[] = [];
  let ringBase = 0;

  for (const way of PESHAWAR_ROADS) {
    if (!pick(way.cls)) continue;
    const pts = way.pts;
    if (pts.length < 2) continue;
    const hw = widthOf(way.cls) / 2;
    const base = pos.length / 3;
    let quads = 0;
    for (let i = 0; i < pts.length; i++) {
      const px = pts[i][0];
      const pz = pts[i][1];
      // per-point perpendicular from prev/next
      const ax = pts[Math.max(0, i - 1)][0];
      const az = pts[Math.max(0, i - 1)][1];
      const bx = pts[Math.min(pts.length - 1, i + 1)][0];
      const bz = pts[Math.min(pts.length - 1, i + 1)][1];
      let dx = bx - ax;
      let dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) { dx = 1; dz = 0; }
      else { dx /= len; dz /= len; }
      const nx = -dz * hw;
      const nz = dx * hw;
      pos.push(px + nx, 0, pz + nz);
      pos.push(px - nx, 0, pz - nz);
      if (i > 0) {
        const L0 = base + (i - 1) * 2;
        const R0 = L0 + 1;
        const L1 = base + i * 2;
        const R1 = L1 + 1;
        // up-facing winding: cross.y > 0 for both triangles
        idx.push(L0, R1, L1, L0, R0, R1);
        quads++;
      }
    }
    if (quads === 0) {
      pos.length = base * 3; // whole way was degenerate — drop its verts
    } else {
      ringBase = pos.length / 3;
    }
  }
  if (ringBase === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const normals = new Float32Array(pos.length);
  for (let i = 0; i < normals.length; i += 3) {
    normals[i + 1] = 1;
  }
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setIndex(idx);
  return { geometry, count: ringBase };
}

function Roads({ scene }: { scene: (typeof THEMES)['dark']['scene'] }) {
  const layers = useMemo(() => {
    const majors = new Set<RoadCls>(['motorway', 'trunk', 'primary']);
    return [
      { key: 'urban', cls: 'urban' as const, geo: buildRibbonLayer(() => true, (c) => ROAD_WIDTH[c] + 0.5), y: -0.07 },
      { key: 'casing', cls: 'casing' as const, geo: buildRibbonLayer(() => true, (c) => ROAD_WIDTH[c] + 0.12), y: -0.05 },
      { key: 'surface', cls: 'surface' as const, geo: buildRibbonLayer(() => true, (c) => ROAD_WIDTH[c]), y: -0.03 },
      { key: 'centre', cls: 'centre' as const, geo: buildRibbonLayer((c) => majors.has(c), () => 0.02), y: -0.012 },
    ];
  }, []);
  const colors: Record<string, string> = {
    urban: scene.urban,
    casing: scene.districtEdge,
    surface: scene.road,
    centre: scene.roadLine,
  };
  return (
    <>
      {layers.map(
        (l) =>
          l.geo && (
            <mesh
              key={l.key}
              geometry={l.geo.geometry}
              position={[0, l.y, 0]}
              renderOrder={l.cls === 'urban' ? 0 : 1}
            >
              <meshStandardMaterial
                color={colors[l.key]}
                roughness={0.9}
                metalness={0.05}
              />
            </mesh>
          ),
      )}
    </>
  );
}

// ---------------------------------------------------------------- terrain

function Building({
  x,
  z,
  h,
  rot,
  scene,
}: {
  x: number;
  z: number;
  h: number;
  rot: number;
  scene: (typeof THEMES)['dark']['scene'];
}) {
  return (
    <group position={[x, 0, z]} rotation={[0, rot, 0]}>
      <mesh position={[0, h / 2, 0]} castShadow={false}>
        <boxGeometry args={[0.75, h, 0.75]} />
        <meshStandardMaterial
          color={scene.building}
          roughness={0.85}
          emissive={scene.emissiveWindows ? scene.window : '#000000'}
          emissiveIntensity={scene.emissiveWindows ? 0.22 : 0}
        />
      </mesh>
      <mesh position={[0, h + 0.05, 0]}>
        <boxGeometry args={[0.85, 0.1, 0.85]} />
        <meshStandardMaterial color={scene.buildingRoof} roughness={0.9} />
      </mesh>
    </group>
  );
}

function Tree({
  x,
  z,
  scene,
}: {
  x: number;
  z: number;
  scene: (typeof THEMES)['dark']['scene'];
}) {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.28, 0]}>
        <cylinderGeometry args={[0.05, 0.07, 0.55, 6]} />
        <meshStandardMaterial color={scene.trunk} roughness={1} />
      </mesh>
      <mesh position={[0, 0.72, 0]}>
        <sphereGeometry args={[0.3, 10, 8]} />
        <meshStandardMaterial color={scene.tree} roughness={0.95} />
      </mesh>
    </group>
  );
}

function DistrictPad({
  zone,
  openCount,
  availableCount,
  scene,
  dimmed,
  showBuildings,
}: {
  zone: string;
  openCount: number;
  availableCount: number;
  scene: (typeof THEMES)['dark']['scene'];
  dimmed: boolean;
  showBuildings: boolean;
}) {
  const heatOn = useOpsStore((s) => s.heatOn);
  const showLabels = useOpsStore((s) => s.layers.zones);
  const c = zoneCentroidXZ(zone);
  const h = 0.14 + 0.1 * Math.min(openCount, 6); // hangs DOWNWARD from -0.06
  const padColor = heatOn
    ? mixDistrictHeat(openCount, scene)
    : scene.district;
  const opacity = dimmed ? 0.35 : 1;

  // seeded decor: 4 outer-ring buildings + 3 trees, deterministic per zone
  const decor = useMemo(() => {
    const rand = mulberry32(hashStr(zone));
    const items: Array<ReactNode> = [];
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + rand() * 0.7;
      const r = 3.1 + rand() * 1.5;
      items.push(
        <Building
          key={`b${i}`}
          x={Math.cos(ang) * r}
          z={Math.sin(ang) * r}
          h={0.7 + rand() * 1.5}
          rot={rand() * Math.PI}
          scene={scene}
        />,
      );
    }
    for (let i = 0; i < 3; i++) {
      const ang = rand() * Math.PI * 2;
      const r = 2.0 + rand() * 1.5;
      items.push(<Tree key={`t${i}`} x={Math.cos(ang) * r} z={Math.sin(ang) * r} scene={scene} />);
    }
    return items;
    // scene identity is stable per theme value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zone, scene]);

  return (
    <group position={[c.x, 0, c.z]}>
      {/* edge trim slab: top fixed at -0.075, under the pad */}
      <mesh position={[0, -0.075 - 0.03 / 2, 0]}>
        <boxGeometry args={[10.3, 0.03, 10.3]} />
        <meshStandardMaterial color={scene.districtEdge} roughness={0.95} transparent opacity={opacity} />
      </mesh>
      {/* pad: top fixed at -0.06, thickness hangs down */}
      <mesh position={[0, -0.06 - h / 2, 0]}>
        <boxGeometry args={[10, h, 10]} />
        <meshStandardMaterial color={padColor} roughness={0.92} transparent opacity={opacity} />
      </mesh>
      {showBuildings && decor}
      {showLabels && <OpsHtml position={[0, 1.7, 0]} center style={{ pointerEvents: 'none' }}>
        <div className="rounded border border-slate-300/70 bg-white/85 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-slate-600 backdrop-blur dark:bg-slate-950/85 dark:text-slate-300 dark:border-slate-700">
          {zone.toUpperCase()} · {openCount} OPEN · {availableCount} READY
        </div>
      </OpsHtml>}
    </group>
  );
}

function mixDistrictHeat(openCount: number, scene: (typeof THEMES)['dark']['scene']): string {
  const t = Math.min(1, openCount / 4);
  const rose = '#f43f5e';
  const from = scene.district === '#101a2e' ? '#101a2e' : '#f1f4fb';
  return mixHex(from, rose, t);
}

function Terrain({ scene, openCounts, availableByZone }: { scene: (typeof THEMES)['dark']['scene']; openCounts: Record<string, number>; availableByZone: Record<string, number> }) {
  const zoneFocus = useOpsStore((s) => s.zoneFocus);
  const showZones = useOpsStore((s) => s.layers.zones);
  const showBuildings = useOpsStore((s) => s.layers.buildings);
  return (
    <>
      <mesh position={[0, -0.16, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[160, 160]} />
        <meshStandardMaterial color={scene.ground} roughness={1} />
      </mesh>
      {showZones && ZONES.map((z) => (
        <DistrictPad
          key={z}
          zone={z}
          openCount={openCounts[z] ?? 0}
          availableCount={availableByZone[z] ?? 0}
          scene={scene}
          dimmed={zoneFocus != null && zoneFocus !== z}
          showBuildings={showBuildings}
        />
      ))}
    </>
  );
}

// ---------------------------------------------------------------- entities

function UnitBody({
  type,
  beacon,
  opacity = 1,
}: {
  type: Resource['type'];
  beacon: string;
  opacity?: number;
}) {
  const mat = (color: string, roughness = 0.5, metalness = 0) => (
    <meshStandardMaterial
      color={color}
      roughness={roughness}
      metalness={metalness}
      transparent={opacity < 1}
      opacity={opacity}
    />
  );
  return (
    <group>
      {type === 'ambulance' && (
        <>
          <mesh position={[0, 0.28, 0]}>
            <boxGeometry args={[0.5, 0.56, 0.95]} />
            {mat('#f1f5f9')}
          </mesh>
          <mesh position={[0, 0.62, 0.1]}>
            <boxGeometry args={[0.45, 0.25, 0.6]} />
            {mat('#dc2626')}
          </mesh>
        </>
      )}
      {type === 'fire_truck' && (
        <mesh position={[0, 0.3, 0]}>
          <boxGeometry args={[0.55, 0.6, 1.05]} />
          {mat('#ef4444')}
        </mesh>
      )}
      {type === 'police_unit' && (
        <mesh position={[0, 0.28, 0]}>
          <boxGeometry args={[0.5, 0.5, 0.85]} />
          {mat('#1e3a8a', 0.4, 0.3)}
        </mesh>
      )}
      {type === 'flood_response_unit' && (
        <mesh position={[0, 0.3, 0]}>
          <boxGeometry args={[0.6, 0.5, 1.0]} />
          {mat('#0ea5e9')}
        </mesh>
      )}
      {type === 'traffic_management_unit' && (
        <mesh position={[0, 0.3, 0]}>
          <coneGeometry args={[0.4, 0.7, 8]} />
          {mat('#f59e0b')}
        </mesh>
      )}
      {/* status beacon */}
      <mesh position={[0, 0.78, 0]}>
        <sphereGeometry args={[0.09, 8, 8]} />
        <meshStandardMaterial
          color={beacon}
          emissive={beacon}
          emissiveIntensity={1.4}
          toneMapped={false}
          transparent={opacity < 1}
          opacity={opacity}
        />
      </mesh>
    </group>
  );
}

function AssignmentEdge({
  route,
  pulseColor,
  animate,
  dim = 1,
}: {
  route: Finalized;
  pulseColor: string;
  animate: boolean;
  dim?: number;
}) {
  const pts = useMemo(() => route.path.map((p) => new THREE.Vector3(p.x, 0.9, p.z)), [route]);
  const pulse = useRef<THREE.Mesh>(null);
  useFrame((state) => {
    if (!animate || !pulse.current) return;
    const t = (state.clock.elapsedTime * 2.2) % route.total;
    const p = pointAlong(route, t);
    pulse.current.position.set(p.x, 0.9, p.z);
    pulse.current.visible = route.total > 1.2;
  });
  return (
    <>
      <Line
        points={pts}
        color={pulseColor}
        lineWidth={1.2}
        dashed
        dashSize={0.35}
        gapSize={0.22}
        transparent
        opacity={0.85 * dim}
      />
      {animate && (
        <mesh ref={pulse}>
          <sphereGeometry args={[0.11, 8, 8]} />
          <meshStandardMaterial color={pulseColor} emissive={pulseColor} emissiveIntensity={2} toneMapped={false} transparent opacity={dim} />
        </mesh>
      )}
    </>
  );
}

function UnitVehicle({
  res,
  latestDecisionFor,
  dimmed,
  theme,
  reducedMotion,
}: {
  res: Resource;
  latestDecisionFor: (incidentId: string) => string | null;
  dimmed: boolean;
  theme: 'light' | 'dark';
  reducedMotion: boolean;
}) {
  const select = useOpsStore((s) => s.select);
  const selected = useOpsStore((s) => s.selection?.kind === 'resource' && s.selection.id === res.resource_id);
  const [hovered, setHovered] = useState(false);
  const routeRef = useRef<Finalized | null>(null);
  const distRef = useRef(0);
  const arrivedRef = useRef(true);
  const group = useRef<THREE.Group>(null);

  const origin = entityPos(res.lat, res.lon, res.zone, res.resource_id);
  const incidentId = res.assigned_incident_id ?? null;

  // street route is pure per (assignment, origin) — compute during render;
  // useFrame resets travel state purely from route identity (no render refs)
  const route = useMemo<Finalized | null>(() => {
    if (!incidentId) return null;
    const [ix, iz] = lookupIncidentPos(incidentId);
    if (ix == null) return null;
    // disconnected graph pair ⇒ beeline (spec D.4)
    return finalize(
      routeAlongRoads({ x: origin.x, z: origin.z }, { x: ix, z: iz }) ?? [
        { x: origin.x, z: origin.z },
        { x: ix, z: iz },
      ],
    );
  }, [incidentId, origin.x, origin.z]);

  useFrame((state, dt) => {
    if (!group.current) return;
    if (routeRef.current !== route) {
      // route changed (or unit un-assigned) → restart travel
      routeRef.current = route;
      distRef.current = 0;
      arrivedRef.current = !route;
    }
    if (route && !arrivedRef.current) {
      distRef.current = Math.min(route.total, distRef.current + Math.min(0.05, dt) * 2.8);
      const p = pointAlong(route, distRef.current);
      group.current.position.set(p.x, 0.24, p.z);
      group.current.rotation.y = p.heading;
      if (distRef.current >= route.total) arrivedRef.current = true;
    } else {
      group.current.position.set(origin.x, 0.24, origin.z);
      if (!reducedMotion && res.status === 'busy') {
        // subtle idle wiggle on scene
        group.current.position.y = 0.24 + Math.sin(state.clock.elapsedTime * 5 + hashStr(res.resource_id)) * 0.02;
      }
    }
  });

  const meta = RESOURCE_STATUS_META[res.status];
  const label = `${res.resource_id} · ${RESOURCE_TYPE_LABEL[res.type]}`;
  const dim = dimmed && !selected ? 0.25 : 1;
  const edgeColor = (() => {
    if (!incidentId) return '#94a3b8';
    const st = latestDecisionFor(incidentId);
    return st ? decisionStateMeta(st as DecisionState).color : '#f59e0b';
  })();

  return (
    <>
      <group
        ref={group}
        scale={dim < 1 ? 1.35 : 1.6}
        visible={dim >= 0.25}
        onClick={(e) => {
          e.stopPropagation();
          select({ kind: 'resource', id: res.resource_id });
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          setHovered(false);
          document.body.style.cursor = 'auto';
        }}
      >
        <UnitBody type={res.type} beacon={res.status === 'offline' ? '#475569' : meta.color} opacity={dim} />
        <mesh position={[0, 0.05, 0]}>
          <circleGeometry args={[0.5, 20]} />
          <meshBasicMaterial color={meta.color} transparent opacity={0.16 * dim} />
        </mesh>
      </group>
      {(hovered || selected) && dim >= 0.25 && (
        <OpsHtml position={[origin.x, 1.5, origin.z]} center style={{ pointerEvents: 'none' }}>
          <EntityChip
            label={label}
            meta={meta.label}
            theme={theme}
            emphasis={selected}
          />
        </OpsHtml>
      )}
      {/* selected: dashed route line; en-route: persistent faint edge (edge
          is memoryless per render: shown whenever an assignment route exists) */}
      {incidentId && route && (
        <AssignmentEdge route={route} pulseColor={edgeColor} animate={!reducedMotion} dim={dim} />
      )}
    </>
  );
}

function lookupIncidentPos(incidentId: string): [number, number] {
  // OpsScene passes incidents through closure via module map set in OpsScene body
  const inc = INCIDENT_LOOKUP.get(incidentId);
  if (!inc) return [null as never, null as never];
  const p = entityPos(inc.lat, inc.lon, inc.zone, inc.incident_id);
  return [p.x, p.z];
}

const INCIDENT_LOOKUP = new Map<string, IncidentRecord>();
const LATEST_DECISIONS = new Map<string, { state: string; priority: string }>();
let lookupsSyncedFor: OpsSnapshot | null = null;

/** Idempotent per-snapshot sync of the module lookup maps (called at the top
 * of the OpsScene render body; a no-op when the snapshot identity is same). */
function syncLookups(snapshot: OpsSnapshot): void {
  if (lookupsSyncedFor === snapshot) return;
  lookupsSyncedFor = snapshot;
  INCIDENT_LOOKUP.clear();
  for (const i of snapshot.incidents) INCIDENT_LOOKUP.set(i.incident_id, i);
  LATEST_DECISIONS.clear();
  // current decision per incident: the API is append-ordered, so the last one wins
  for (const d of currentDecisions(snapshot.decisions)) {
    LATEST_DECISIONS.set(d.incident_id, { state: d.state, priority: d.priority });
  }
}

function IncidentPin({
  inc,
  theme,
  reducedMotion,
  dimmed,
}: {
  inc: IncidentRecord;
  theme: 'light' | 'dark';
  reducedMotion: boolean;
  dimmed: boolean;
}) {
  const select = useOpsStore((s) => s.select);
  const selected = useOpsStore((s) => s.selection?.kind === 'incident' && s.selection.id === inc.incident_id);
  const [hovered, setHovered] = useState(false);
  const pin = useRef<THREE.Group>(null);
  const strobe = useRef<THREE.Mesh>(null);

  const p = entityPos(inc.lat, inc.lon, inc.zone, inc.incident_id);
  const color = PRIORITY_META[priorityOf(inc)].color;
  const stage = lifecycleIndex(inc.lifecycle);
  const resolved = inc.lifecycle === 'resolved';
  const held = latestDecisionStateOf(inc.incident_id) === 'HOLD_FOR_HUMAN';
  const contention = latestDecisionStateOf(inc.incident_id) === 'CONTENTION_ESCALATION';
  const dim = dimmed && !selected ? 0.15 : resolved ? 0.35 : 1;

  useFrame((state, dt) => {
    if (pin.current && !reducedMotion && !resolved) {
      pin.current.rotation.y += Math.min(0.05, dt) * 1.2;
    }
    if (strobe.current) {
      if (reducedMotion) {
        strobe.current.scale.setScalar(1.5);
        (strobe.current.material as THREE.MeshBasicMaterial).opacity = 0.7;
      } else {
        const phase = (state.clock.elapsedTime % 1.2) / 1.2;
        strobe.current.scale.setScalar(1.0 + phase * 1.8);
        (strobe.current.material as THREE.MeshBasicMaterial).opacity = (1 - phase) * 0.8;
      }
    }
  });

  const label = `${inc.incident_id} · ${INCIDENT_TYPE_LABEL[inc.incident_type]} · ${LIFECYCLE_STAGES[stage].toUpperCase()}`;
  return (
    <>
      <group
        position={[p.x, 0, p.z]}
        onClick={(e) => {
          e.stopPropagation();
          select({ kind: 'incident', id: inc.incident_id });
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          setHovered(false);
          document.body.style.cursor = 'auto';
        }}
      >
        <group ref={pin} position={[0, 1.15, 0]}>
          {/* inverted cone apex-down */}
          <mesh position={[0, -0.55, 0]}>
            <coneGeometry args={[0.32, 1.1, 10]} />
            <meshStandardMaterial color={color} roughness={0.45} transparent opacity={dim} />
          </mesh>
          <mesh>
            <sphereGeometry args={[0.45, 18, 14]} />
            <meshStandardMaterial
              color={color}
              roughness={0.35}
              emissive={color}
              emissiveIntensity={0.5}
              transparent
              opacity={dim}
            />
          </mesh>
        </group>
        {/* HOLD: static amber ring */}
        {held && (
          <mesh position={[0, 0.06, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.72, 0.95, 28]} />
            <meshBasicMaterial color="#f59e0b" transparent opacity={0.85} side={THREE.DoubleSide} />
          </mesh>
        )}
        {/* CONTENTION: strobing expanding rose ring */}
        {contention && (
          <mesh ref={strobe} position={[0, 0.08, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.85, 1.05, 32]} />
            <meshBasicMaterial color="#f43f5e" transparent opacity={0.7} side={THREE.DoubleSide} />
          </mesh>
        )}
        {/* selection halo */}
        {selected && (
          <mesh position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.95, 1.15, 32]} />
            <meshBasicMaterial color={theme === 'dark' ? '#00e5ff' : '#2266ff'} transparent opacity={0.9} side={THREE.DoubleSide} />
          </mesh>
        )}
      </group>
      {(hovered || selected) && (
        <OpsHtml position={[p.x, 2.1, p.z]} center style={{ pointerEvents: 'none' }}>
          <EntityChip label={label} meta={resolved ? 'RESOLVED' : LIFECYCLE_STAGES[stage].toUpperCase()} theme={theme} emphasis={selected} />
        </OpsHtml>
      )}
    </>
  );
}

function EntityChip({
  label,
  meta,
  theme,
  emphasis,
}: {
  label: string;
  meta: string;
  theme: 'light' | 'dark';
  emphasis: boolean;
}) {
  return (
    <div
      className={`whitespace-nowrap rounded px-2 py-1 font-mono shadow-lg text-[10px] backdrop-blur ${
        emphasis ? 'text-[11px]' : ''
      } ${
        theme === 'dark'
          ? 'bg-slate-950/90 text-cyan-100 border border-cyan-500/50'
          : 'bg-white/95 text-slate-700 border border-slate-300'
      }`}
    >
      {label}
      <span className="ml-2 opacity-70">{meta}</span>
    </div>
  );
}

function ClusterMarker({
  x,
  z,
  count,
  theme,
}: {
  x: number;
  z: number;
  count: number;
  theme: 'light' | 'dark';
}) {
  const focusAt = useOpsStore((s) => s.focusAt);
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 1.0, 0]}>
        <sphereGeometry args={[0.85, 16, 12]} />
        <meshStandardMaterial
          color={theme === 'dark' ? '#00e5ff' : '#2266ff'}
          emissive={theme === 'dark' ? '#00e5ff' : '#2266ff'}
          emissiveIntensity={0.6}
          roughness={0.4}
          transparent
          opacity={0.9}
          toneMapped={false}
        />
      </mesh>
      <OpsHtml position={[0, 2.0, 0]} center>
        <button
          onClick={(e) => {
            e.stopPropagation();
            focusAt(x, z);
          }}
          className={`rounded border px-2 py-1 font-mono shadow-lg backdrop-blur ${
            theme === 'dark'
              ? 'bg-slate-950/90 text-cyan-200 border-cyan-500/60 hover:bg-slate-800'
              : 'bg-white/95 text-slate-700 border-slate-300 hover:bg-slate-100'
          } text-[10px]`}
        >
          {count} incidents ▸
        </button>
      </OpsHtml>
    </group>
  );
}

// ---------------------------------------------------------------- orchestration

function priorityOf(inc: IncidentRecord): keyof typeof PRIORITY_META {
  // route via latest decision priority if present, else MEDIUM
  const d = LATEST_DECISIONS.get(inc.incident_id);
  return (d?.priority as keyof typeof PRIORITY_META) ?? 'MEDIUM';
}

function latestDecisionStateOf(incidentId: string): string | null {
  return LATEST_DECISIONS.get(incidentId)?.state ?? null;
}

export function OpsScene({ snapshot }: { snapshot: OpsSnapshot }) {
  const themeName = useOpsStore((s) => s.themeName);
  const zoom = useOpsStore((s) => s.zoom);
  const search = useOpsStore((s) => s.search);
  const zoneFocus = useOpsStore((s) => s.zoneFocus);
  const layers = useOpsStore((s) => s.layers);
  const resourceTypes = useOpsStore((s) => s.resourceTypes);
  const reducedMotion = useReducedMotion();
  const scene = THEMES[themeName].scene;

  // module-level lookup tables (cheap, rebuilt per bundle change)
  syncLookups(snapshot);

  const openCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const i of snapshot.incidents) {
      if (i.lifecycle === 'resolved') continue;
      m[i.zone] = (m[i.zone] ?? 0) + 1;
    }
    return m;
  }, [snapshot.incidents]);

  const availableByZone = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const resource of snapshot.resources) {
      if (resource.status === 'available') counts[resource.zone] = (counts[resource.zone] ?? 0) + 1;
    }
    return counts;
  }, [snapshot.resources]);

  const searchKey = search.trim().toLowerCase();
  const isSearchDim = (zone: string, id: string, label: string): boolean => {
    if (!searchKey) return false;
    return ![id, zone, label].some((f) => f.toLowerCase().includes(searchKey));
  };

  const clusterOn = zoom < 40;
  const clusters = useMemo(() => {
    if (!clusterOn) return null;
    const cell = 4;
    const map = new Map<string, { x: number; z: number; items: IncidentRecord[] }>();
    for (const inc of snapshot.incidents) {
      if (zoneFocus && inc.zone !== zoneFocus) continue;
      const p = entityPos(inc.lat, inc.lon, inc.zone, inc.incident_id);
      const k = `${Math.floor(p.x / cell)}:${Math.floor(p.z / cell)}`;
      const b = map.get(k) ?? { x: 0, z: 0, items: [] };
      b.x += p.x;
      b.z += p.z;
      b.items.push(inc);
      map.set(k, b);
    }
    return [...map.values()]
      .map((b) => ({ x: b.x / b.items.length, z: b.z / b.items.length, n: b.items.length }))
      .filter((b) => b.n > 1);
  }, [clusterOn, snapshot.incidents, zoneFocus]);

  const latestDecisionFor = (incidentId: string): string | null => latestDecisionStateOf(incidentId);

  return (
    <>
      <color attach="background" args={[scene.background]} />
      <fog attach="fog" args={[scene.fog, 60, 160]} />
      <ambientLight intensity={themeName === 'dark' ? 0.5 : 0.9} color={scene.ambient} />
      <hemisphereLight
        args={[scene.ambient, scene.ground, themeName === 'dark' ? 0.35 : 0.6]}
      />
      <directionalLight
        position={[18, 26, 14]}
        intensity={themeName === 'dark' ? 0.7 : 1.15}
        color={scene.sun}
        castShadow={themeName === 'light'}
        shadow-camera-left={-26}
        shadow-camera-right={26}
        shadow-camera-top={26}
        shadow-camera-bottom={-26}
        shadow-mapSize={[1024, 1024]}
      />
      {themeName === 'dark' && (
        <pointLight position={[8, 12, 8]} color={scene.accent} intensity={45} distance={42} decay={2} />
      )}

      <IsoRig />

      <Terrain scene={scene} openCounts={openCounts} availableByZone={availableByZone} />
      <Roads scene={scene} />

      {/* entities */}
      {layers.resources && snapshot.resources.filter((r) => resourceTypes[r.type]).map((r) => (
        <UnitVehicle
          key={r.resource_id}
          res={r}
          latestDecisionFor={latestDecisionFor}
          dimmed={
            (searchKey ? isSearchDim(r.zone, r.resource_id, RESOURCE_TYPE_LABEL[r.type]) : false) ||
            (zoneFocus != null && r.zone !== zoneFocus)
          }
          theme={themeName}
          reducedMotion={reducedMotion}
        />
      ))}

      {/* incidents: clustered at low zoom, pins otherwise */}
      {layers.incidents && (clusterOn && clusters
        ? snapshot.incidents
            .filter((inc) => !zoneFocus || inc.zone === zoneFocus)
            .filter((inc) => {
              const p = entityPos(inc.lat, inc.lon, inc.zone, inc.incident_id);
              return !clusters.some(
                (c) => Math.floor(p.x / 4) === Math.floor(c.x / 4) && Math.floor(p.z / 4) === Math.floor(c.z / 4),
              );
            })
            .map((inc) => (
              <IncidentPin key={inc.incident_id} inc={inc} theme={themeName} reducedMotion={reducedMotion} dimmed={!!searchKey} />
            ))
        : snapshot.incidents
            .filter((inc) => !zoneFocus || inc.zone === zoneFocus)
            .map((inc) => (
              <IncidentPin key={inc.incident_id} inc={inc} theme={themeName} reducedMotion={reducedMotion} dimmed={!!searchKey} />
            )))}
      {layers.incidents && clusterOn && clusters?.map((c) => <ClusterMarker key={`cl${c.x}:${c.z}`} x={c.x} z={c.z} count={c.n} theme={themeName} />)}

      <ContactShadows
        position={[0, -0.15, 0]}
        scale={44}
        resolution={1024}
        blur={2.4}
        opacity={themeName === 'dark' ? 0.35 : 0.5}
        frames={1}
      />
    </>
  );
}
