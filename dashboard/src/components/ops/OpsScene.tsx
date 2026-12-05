/**
 * City Ops 3D scene (D.3). R3F, orthographic iso rig.
 * Streets from data/peshawarRoads.ts merged into 4 single-draw layers;
 * units run street routes (opsRouter); pins spin with HOLD/CONTENTION rings;
 * clusters at low zoom; no postprocessing; DPR clamped by Canvas owner.
 * StateCapture keeps the R3F root state in a module ref for imperative
 * re-framing (export/deep-link needs).
 */
import { useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type RefObject } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Html, Line, ContactShadows, RoundedBox } from '@react-three/drei';
import { PESHAWAR_ROADS, ROAD_WIDTH, type RoadCls } from '../../data/peshawarRoads';
import { ZONE_GEO } from '../../data/peshawarZones';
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

const GEO_SCALE = 95;
const GEO_LAT = 34.008;
const GEO_LON = 71.578;
const ZONE_TINT: Record<string, string> = {
  central: '#22d3ee', north: '#3b82f6', south: '#22c55e', east: '#f59e0b', west: '#818cf8',
};
const BUILDING_TINT: Record<string, string> = {
  central: '#c4cfdb', north: '#afbdcc', south: '#b9c8d2', east: '#c8c1b5', west: '#b2bfd1',
};

function zoneXZ([lat, lon]: [number, number]): [number, number] {
  return [(lon - GEO_LON) * GEO_SCALE, -(lat - GEO_LAT) * GEO_SCALE];
}

function pointInPolygon(x: number, z: number, polygon: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, zi] = polygon[i];
    const [xj, zj] = polygon[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function distanceToSegmentSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax;
  const dz = bz - az;
  const len = dx * dx + dz * dz;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len));
  const x = ax + t * dx - px;
  const z = az + t * dz - pz;
  return x * x + z * z;
}

interface CityLot { x: number; z: number; w: number; d: number; h: number; zone: string }
interface CityPlan { lots: CityLot[]; parks: Array<{ x: number; z: number }> }

/** City massing is seeded from the real zone footprints and leaves mapped OSM
 * street corridors clear. Operational entities still come only from the snapshot. */
function makeCityPlan(): CityPlan {
  const zones = ZONE_GEO.map((zone) => ({ ...zone, polygonXZ: zone.polygon.map(zoneXZ) }));
  const lots: CityLot[] = [];
  const parks: CityPlan['parks'] = [];
  for (let z = -11.8; z <= 11.8; z += 0.9) {
    for (let x = -12.2; x <= 12.2; x += 0.96) {
      const zone = zones.find((candidate) => pointInPolygon(x, z, candidate.polygonXZ));
      if (!zone) continue;
      const seed = hashStr(`${zone.id}:${x.toFixed(1)}:${z.toFixed(1)}`);
      const jitter = ((seed % 1000) / 1000 - 0.5) * 0.2;
      const bx = x + jitter;
      const bz = z - jitter * 0.7;
      let nearRoad = false;
      for (const way of PESHAWAR_ROADS) {
        for (let i = 1; i < way.pts.length; i++) {
          if (distanceToSegmentSq(bx, bz, ...way.pts[i - 1], ...way.pts[i]) < (ROAD_WIDTH[way.cls] / 2 + 0.54) ** 2) {
            nearRoad = true;
            break;
          }
        }
        if (nearRoad) break;
      }
      if (nearRoad) continue;
      const r = seed / 0xffffffff;
      if (seed % 47 === 0) {
        parks.push({ x: bx, z: bz });
        continue;
      }
      const centralScale = zone.id === 'central' ? 1.35 : 1;
      lots.push({
        x: bx, z: bz,
        w: 0.46 + (r % 0.34), d: 0.46 + ((r * 7.31) % 0.34),
        h: (0.58 + r * 1.12) * centralScale,
        zone: zone.id,
      });
    }
  }
  return { lots, parks };
}

function UrbanFabric({ scene }: { scene: (typeof THEMES)['dark']['scene'] }) {
  const plan = useMemo(() => makeCityPlan(), []);
  const { lots, parks } = plan;
  const windows = useMemo(() => lots.flatMap((lot) => {
    const floors = Math.max(1, Math.floor(lot.h / 0.36));
    return Array.from({ length: floors }, (_, floor) => {
      const y = 0.2 + floor * 0.34;
      return [
        { x: lot.x - lot.w * 0.22, y, z: lot.z + lot.d / 2 + 0.012, sx: lot.w * 0.18, sy: 0.12, sz: 0.024, side: false },
        { x: lot.x + lot.w * 0.22, y, z: lot.z + lot.d / 2 + 0.012, sx: lot.w * 0.18, sy: 0.12, sz: 0.024, side: false },
        { x: lot.x + lot.w / 2 + 0.012, y, z: lot.z - lot.d * 0.22, sx: lot.d * 0.18, sy: 0.12, sz: 0.024, side: true },
        { x: lot.x + lot.w / 2 + 0.012, y, z: lot.z + lot.d * 0.22, sx: lot.d * 0.18, sy: 0.12, sz: 0.024, side: true },
      ];
    }).flat();
  }), [lots]);
  const buildings = useRef<THREE.InstancedMesh>(null);
  const rooftops = useRef<THREE.InstancedMesh>(null);
  const footprints = useRef<THREE.InstancedMesh>(null);
  const facadeWindows = useRef<THREE.InstancedMesh>(null);
  const colors = useMemo(() => new Map(Object.entries(BUILDING_TINT).map(([zone, tint]) => [zone, new THREE.Color(tint)])), []);

  useLayoutEffect(() => {
    const body = buildings.current;
    const roof = rooftops.current;
    const pad = footprints.current;
    const glass = facadeWindows.current;
    if (!body || !roof || !pad || !glass) return;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    lots.forEach((lot, i) => {
      position.set(lot.x, lot.h / 2, lot.z);
      scale.set(lot.w, lot.h, lot.d);
      matrix.compose(position, quaternion, scale);
      body.setMatrixAt(i, matrix);
      body.setColorAt(i, colors.get(lot.zone) ?? new THREE.Color(scene.building));
      position.set(lot.x, lot.h + 0.035, lot.z);
      scale.set(lot.w + 0.08, 0.07, lot.d + 0.08);
      matrix.compose(position, quaternion, scale);
      roof.setMatrixAt(i, matrix);
      roof.setColorAt(i, colors.get(lot.zone) ?? new THREE.Color(scene.buildingRoof));
      position.set(lot.x, -0.105, lot.z);
      scale.set(lot.w + 0.16, 0.055, lot.d + 0.16);
      matrix.compose(position, quaternion, scale);
      pad.setMatrixAt(i, matrix);
    });
    windows.forEach((window, i) => {
      position.set(window.x, window.y, window.z);
      scale.set(window.sx, window.sy, window.sz);
      if (window.side) quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
      else quaternion.identity();
      matrix.compose(position, quaternion, scale);
      glass.setMatrixAt(i, matrix);
    });
    body.instanceMatrix.needsUpdate = true;
    roof.instanceMatrix.needsUpdate = true;
    pad.instanceMatrix.needsUpdate = true;
    glass.instanceMatrix.needsUpdate = true;
    if (body.instanceColor) body.instanceColor.needsUpdate = true;
    if (roof.instanceColor) roof.instanceColor.needsUpdate = true;
  }, [lots, windows, colors, scene.building, scene.buildingRoof]);

  if (!lots.length) return null;
  return (
    <>
      {parks.map((park, index) => <PocketPark key={`park-${index}`} x={park.x} z={park.z} scene={scene} />)}
      <instancedMesh ref={footprints} args={[undefined, undefined, lots.length]} receiveShadow>
        <boxGeometry args={[1, 1, 1]} /><meshStandardMaterial color="#1a2b40" roughness={0.92} />
      </instancedMesh>
      <instancedMesh ref={buildings} args={[undefined, undefined, lots.length]} castShadow receiveShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color={scene.building} roughness={0.82} metalness={0.08} emissive={scene.emissiveWindows ? scene.window : '#000000'} emissiveIntensity={scene.emissiveWindows ? 0.12 : 0} />
      </instancedMesh>
      <instancedMesh ref={rooftops} args={[undefined, undefined, lots.length]}>
        <boxGeometry args={[1, 1, 1]} /><meshStandardMaterial color={scene.buildingRoof} roughness={0.86} metalness={0.12} />
      </instancedMesh>
      <instancedMesh ref={facadeWindows} args={[undefined, undefined, windows.length]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color={scene.window} emissive={scene.emissiveWindows ? scene.window : '#000000'} emissiveIntensity={scene.emissiveWindows ? 0.2 : 0} roughness={0.32} metalness={0.18} />
      </instancedMesh>
    </>
  );
}

function PocketPark({ x, z, scene }: { x: number; z: number; scene: (typeof THEMES)['dark']['scene'] }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, -0.075, 0]} receiveShadow>
        <boxGeometry args={[0.82, 0.06, 0.82]} />
        <meshStandardMaterial color={scene.tree} roughness={0.95} />
      </mesh>
      {[-0.2, 0.2].map((offset) => <group key={offset} position={[offset, 0, offset * -0.65]}>
        <mesh position={[0, 0.16, 0]}>
          <cylinderGeometry args={[0.035, 0.045, 0.32, 6]} />
          <meshStandardMaterial color={scene.trunk} roughness={1} />
        </mesh>
        <mesh position={[0, 0.39, 0]}>
          <coneGeometry args={[0.19, 0.42, 7]} />
          <meshStandardMaterial color={scene.tree} roughness={0.9} />
        </mesh>
      </group>)}
    </group>
  );
}

function Streetlights() {
  const positions = useMemo(() => {
    const points: Array<{ x: number; z: number }> = [];
    const eligibleRoads = new Set<RoadCls>(['trunk', 'primary', 'secondary']);
    for (const way of PESHAWAR_ROADS) {
      if (!eligibleRoads.has(way.cls)) continue;
      for (let i = 2; i < way.pts.length - 1; i += 12) {
        const [x, z] = way.pts[i];
        const [ax, az] = way.pts[i - 1];
        const [bx, bz] = way.pts[i + 1];
        const dx = bx - ax;
        const dz = bz - az;
        const length = Math.hypot(dx, dz) || 1;
        const side = (i % 2 ? 1 : -1) * 0.76;
        const px = x - (dz / length) * side;
        const pz = z + (dx / length) * side;
        if (Math.abs(px) < 13 && Math.abs(pz) < 13) points.push({ x: px, z: pz });
      }
    }
    return points;
  }, []);
  const poles = useRef<THREE.InstancedMesh>(null);
  const arms = useRef<THREE.InstancedMesh>(null);
  const lamps = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    if (!poles.current || !arms.current || !lamps.current) return;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3(1, 1, 1);
    const quaternion = new THREE.Quaternion();
    positions.forEach(({ x, z }, index) => {
      position.set(x, 0.36, z);
      matrix.compose(position, quaternion, scale);
      poles.current?.setMatrixAt(index, matrix);
      position.set(x + 0.07, 0.72, z);
      arms.current?.setMatrixAt(index, matrix.compose(position, quaternion, scale));
      position.set(x + 0.15, 0.71, z);
      lamps.current?.setMatrixAt(index, matrix.compose(position, quaternion, scale));
    });
    poles.current.instanceMatrix.needsUpdate = true;
    arms.current.instanceMatrix.needsUpdate = true;
    lamps.current.instanceMatrix.needsUpdate = true;
  }, [positions]);
  if (!positions.length) return null;
  return <>
    <instancedMesh ref={poles} args={[undefined, undefined, positions.length]}>
      <cylinderGeometry args={[0.018, 0.026, 0.72, 5]} /><meshStandardMaterial color="#687b8c" metalness={0.35} roughness={0.65} />
    </instancedMesh>
    <instancedMesh ref={arms} args={[undefined, undefined, positions.length]}>
      <boxGeometry args={[0.16, 0.025, 0.025]} /><meshStandardMaterial color="#687b8c" metalness={0.35} roughness={0.65} />
    </instancedMesh>
    <instancedMesh ref={lamps} args={[undefined, undefined, positions.length]}>
      <boxGeometry args={[0.09, 0.04, 0.06]} /><meshStandardMaterial color="#d4c994" emissive="#d4c994" emissiveIntensity={0.55} roughness={0.4} />
    </instancedMesh>
  </>;
}

function DistrictPad({
  zone,
  openCount,
  availableCount,
  scene,
  dimmed,
}: {
  zone: string;
  openCount: number;
  availableCount: number;
  scene: (typeof THEMES)['dark']['scene'];
  dimmed: boolean;
}) {
  const heatOn = useOpsStore((s) => s.heatOn);
  const showLabels = useOpsStore((s) => s.layers.zones);
  const c = zoneCentroidXZ(zone);
  const padColor = heatOn
    ? mixDistrictHeat(openCount, scene)
    : scene.district;
  const opacity = dimmed ? 0.35 : 1;
  const zoneGeo = ZONE_GEO.find((item) => item.id === zone);
  const boundary = useMemo(() => {
    if (!zoneGeo) return null;
    const pts = zoneGeo.polygon.map(zoneXZ);
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], -pts[0][1]);
    pts.slice(1).forEach(([x, z]) => shape.lineTo(x, -z));
    shape.closePath();
    return { fill: new THREE.ShapeGeometry(shape), points: [...pts.map(([x, z]) => new THREE.Vector3(x, 0.015, z)), new THREE.Vector3(pts[0][0], 0.015, pts[0][1])] };
  }, [zoneGeo]);

  return (
    <group>
      {boundary && <>
        <mesh geometry={boundary.fill} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.08, 0]}>
          <meshBasicMaterial color={padColor} transparent opacity={opacity * 0.23} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
        <Line points={boundary.points} color={ZONE_TINT[zone] ?? scene.accent} lineWidth={1.05} transparent opacity={opacity * 0.72} />
      </>}
      {showLabels && <OpsHtml position={[c.x, 1.45, c.z]} center style={{ pointerEvents: 'none' }}>
        <div className="rounded-md border bg-slate-950/85 px-2.5 py-1 font-mono text-[10px] tracking-wide text-slate-100 shadow-lg backdrop-blur" style={{ borderColor: `${ZONE_TINT[zone] ?? scene.accent}80` }}>
          <span className="font-semibold">{zoneGeo?.name ?? zone}</span><span className="ml-2 text-slate-300">{openCount} incidents · {availableCount} ready</span>
        </div>
      </OpsHtml>}
    </group>
  );
}

function mixDistrictHeat(openCount: number, scene: (typeof THEMES)['dark']['scene']): string {
  const t = Math.min(1, openCount / 4);
  const rose = '#f43f5e';
  return mixHex(scene.district, rose, t);
}

function Terrain({ scene, openCounts, availableByZone }: { scene: (typeof THEMES)['dark']['scene']; openCounts: Record<string, number>; availableByZone: Record<string, number> }) {
  const zoneFocus = useOpsStore((s) => s.zoneFocus);
  const showZones = useOpsStore((s) => s.layers.zones);
  const showBuildings = useOpsStore((s) => s.layers.buildings);
  const ground = useMemo(() => {
    const geometry = new THREE.PlaneGeometry(34, 34, 40, 40);
    geometry.rotateX(-Math.PI / 2);
    const position = geometry.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(position.count * 3);
    const base = new THREE.Color(scene.ground);
    const highlight = new THREE.Color('#34485f');
    const color = new THREE.Color();
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const z = position.getZ(i);
      const relief = Math.sin(x * 0.24 + Math.sin(z * 0.12)) * 0.018 + Math.cos(z * 0.31) * 0.012;
      position.setY(i, relief);
      const texture = (Math.sin(x * 0.47) * Math.cos(z * 0.39) + 1) * 0.025;
      color.lerpColors(base, highlight, texture);
      color.toArray(colors, i * 3);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    return geometry;
  }, [scene.ground]);
  return (
    <>
      <mesh geometry={ground} position={[0, -0.16, 0]} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.96} metalness={0.015} />
      </mesh>
      {showBuildings && <UrbanFabric scene={scene} />}
      <Streetlights />
      {showZones && ZONES.map((z) => (
        <DistrictPad
          key={z}
          zone={z}
          openCount={openCounts[z] ?? 0}
          availableCount={availableByZone[z] ?? 0}
          scene={scene}
          dimmed={zoneFocus != null && zoneFocus !== z}
        />
      ))}
    </>
  );
}

// ---------------------------------------------------------------- entities

function EmergencyLightBar({ active, reducedMotion, opacity }: { active: boolean; reducedMotion: boolean; opacity: number }) {
  const red = useRef<THREE.MeshStandardMaterial>(null);
  const blue = useRef<THREE.MeshStandardMaterial>(null);
  useFrame((state) => {
    const alternating = !reducedMotion && Math.sin(state.clock.elapsedTime * 7) > 0;
    if (red.current) red.current.emissiveIntensity = active ? (reducedMotion ? 0.85 : alternating ? 1.8 : 0.2) : 0.12;
    if (blue.current) blue.current.emissiveIntensity = active ? (reducedMotion ? 0.85 : alternating ? 0.2 : 1.8) : 0.12;
  });
  return (
    <group position={[0, 0.86, 0.14]}>
      <mesh position={[-0.09, 0, 0]}>
        <boxGeometry args={[0.13, 0.07, 0.1]} />
        <meshStandardMaterial ref={red} color="#ef4444" emissive="#ef4444" emissiveIntensity={active ? 0.9 : 0.3} transparent opacity={opacity} />
      </mesh>
      <mesh position={[0.09, 0, 0]}>
        <boxGeometry args={[0.13, 0.07, 0.1]} />
        <meshStandardMaterial ref={blue} color="#3b82f6" emissive="#3b82f6" emissiveIntensity={active ? 0.9 : 0.3} transparent opacity={opacity} />
      </mesh>
    </group>
  );
}

function UnitBody({
  type,
  beacon,
  opacity = 1,
  active,
  reducedMotion,
}: {
  type: Resource['type'];
  beacon: string;
  opacity?: number;
  active: boolean;
  reducedMotion: boolean;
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
      <mesh position={[0, 0.19, 0]} castShadow>
        <boxGeometry args={[0.56, 0.22, type === 'fire_truck' ? 1.12 : 0.98]} />{mat('#101a28', 0.72)}
      </mesh>
      {[-1, 1].map((side) => [-0.3, 0.3].map((axle) => (
        <mesh key={`${side}:${axle}`} position={[side * 0.29, 0.15, axle]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.13, 0.13, 0.08, 10]} />{mat('#080d14', 0.95)}
        </mesh>
      )))}
      {type === 'ambulance' && <>
        <RoundedBox args={[0.56, 0.46, 0.9]} radius={0.055} smoothness={2} position={[0, 0.43, -0.01]} castShadow>{mat('#e8edf1', 0.42)}</RoundedBox>
        <RoundedBox args={[0.5, 0.36, 0.42]} radius={0.045} smoothness={2} position={[0, 0.67, 0.22]}>{mat('#f1f5f9', 0.38)}</RoundedBox>
        <mesh position={[0, 0.68, 0.437]}><boxGeometry args={[0.38, 0.2, 0.018]} />{mat('#10283b', 0.2, 0.2)}</mesh>
        {[-1, 1].map((side) => <group key={side}>
          <mesh position={[side * 0.286, 0.68, 0.2]}><boxGeometry args={[0.018, 0.16, 0.24]} />{mat('#183348', 0.24, 0.2)}</mesh>
          <mesh position={[side * 0.286, 0.46, 0.05]}><boxGeometry args={[0.02, 0.075, 0.62]} />{mat('#d7424c')}</mesh>
        </group>)}
      </>}
      {type === 'fire_truck' && <>
        <RoundedBox args={[0.59, 0.45, 0.98]} radius={0.055} smoothness={2} position={[0, 0.43, -0.05]} castShadow>{mat('#d63d35', 0.46)}</RoundedBox>
        <RoundedBox args={[0.51, 0.35, 0.39]} radius={0.05} smoothness={2} position={[0, 0.67, 0.35]}>{mat('#ef5146', 0.4)}</RoundedBox>
        <mesh position={[0, 0.67, 0.55]}><boxGeometry args={[0.38, 0.2, 0.02]} />{mat('#173047', 0.2)}</mesh>
        <mesh position={[0, 0.72, -0.08]}><boxGeometry args={[0.2, 0.1, 0.7]} />{mat('#bdc7ce', 0.35, 0.45)}</mesh>
        <mesh position={[0, 0.91, -0.08]}><boxGeometry args={[0.06, 0.08, 0.72]} />{mat('#d6dfe5', 0.35, 0.5)}</mesh>
        {[-1, 1].map((side) => <group key={side}>
          <mesh position={[side * 0.3, 0.66, 0.34]}><boxGeometry args={[0.018, 0.2, 0.22]} />{mat('#173047', 0.22, 0.2)}</mesh>
          {[-0.37, -0.08].map((z) => <mesh key={z} position={[side * 0.3, 0.4, z]}><boxGeometry args={[0.02, 0.16, 0.2]} />{mat('#a92f2b', 0.62)}</mesh>)}
        </group>)}
      </>}
      {type === 'police_unit' && <>
        <RoundedBox args={[0.56, 0.34, 0.85]} radius={0.07} smoothness={2} position={[0, 0.4, -0.02]} castShadow>{mat('#172c48', 0.35, 0.25)}</RoundedBox>
        <RoundedBox args={[0.45, 0.25, 0.43]} radius={0.06} smoothness={2} position={[0, 0.61, 0.07]}>{mat('#0e1d30', 0.25, 0.2)}</RoundedBox>
        {[-1, 1].map((side) => <group key={side}>
          <mesh position={[side * 0.285, 0.62, 0.1]}><boxGeometry args={[0.018, 0.13, 0.2]} />{mat('#24445e', 0.23, 0.2)}</mesh>
          <mesh position={[side * 0.29, 0.4, 0.02]}><boxGeometry args={[0.02, 0.14, 0.36]} />{mat('#e2e8ef', 0.45)}</mesh>
        </group>)}
      </>}
      {type === 'flood_response_unit' && <>
        <RoundedBox args={[0.62, 0.4, 0.94]} radius={0.065} smoothness={2} position={[0, 0.41, -0.03]} castShadow>{mat('#147e91', 0.5)}</RoundedBox>
        <RoundedBox args={[0.5, 0.35, 0.43]} radius={0.055} smoothness={2} position={[0, 0.65, 0.23]}>{mat('#159bb1', 0.4)}</RoundedBox>
        <mesh position={[0, 0.65, 0.45]}><boxGeometry args={[0.38, 0.19, 0.02]} />{mat('#132b3e', 0.2)}</mesh>
        <mesh position={[0, 0.83, -0.08]}><boxGeometry args={[0.35, 0.07, 0.2]} />{mat('#f0b547', 0.4)}</mesh>
        {[-1, 1].map((side) => <mesh key={side} position={[side * 0.316, 0.64, 0.2]}><boxGeometry args={[0.018, 0.15, 0.22]} />{mat('#17384b', 0.25, 0.15)}</mesh>)}
      </>}
      {type === 'traffic_management_unit' && <>
        <RoundedBox args={[0.58, 0.42, 0.91]} radius={0.06} smoothness={2} position={[0, 0.41, -0.02]} castShadow>{mat('#d88924', 0.55)}</RoundedBox>
        <RoundedBox args={[0.48, 0.33, 0.42]} radius={0.05} smoothness={2} position={[0, 0.64, 0.22]}>{mat('#e9a331', 0.45)}</RoundedBox>
        <mesh position={[0, 0.64, 0.43]}><boxGeometry args={[0.37, 0.18, 0.02]} />{mat('#152b3c', 0.2)}</mesh>
        <mesh position={[0, 0.86, -0.04]}><boxGeometry args={[0.34, 0.08, 0.13]} />{mat('#f5c04d')}</mesh>
        {[-1, 1].map((side) => <mesh key={side} position={[side * 0.29, 0.65, 0.2]}><boxGeometry args={[0.018, 0.15, 0.22]} />{mat('#213949', 0.23, 0.2)}</mesh>)}
      </>}
      <EmergencyLightBar active={active} reducedMotion={reducedMotion} opacity={opacity} />
      {/* status beacon */}
      <mesh position={[0, 0.96, 0]}>
        <boxGeometry args={[0.18, 0.08, 0.12]} />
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
        <UnitBody
          type={res.type}
          beacon={res.status === 'offline' ? '#475569' : meta.color}
          opacity={dim}
          active={res.status === 'assigned' || res.status === 'busy'}
          reducedMotion={reducedMotion}
        />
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
  const activityRing = useRef<THREE.Mesh>(null);

  const p = entityPos(inc.lat, inc.lon, inc.zone, inc.incident_id);
  const color = PRIORITY_META[priorityOf(inc)].color;
  const typeColor = ({ fire: '#fb7185', flood: '#38bdf8', accident: '#fbbf24', traffic_spike: '#a78bfa' } as const)[inc.incident_type];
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
    if (activityRing.current && !resolved) {
      const pulse = reducedMotion ? 0 : (Math.sin(state.clock.elapsedTime * 2.1) + 1) / 2;
      activityRing.current.scale.setScalar(1 + pulse * 0.14);
      (activityRing.current.material as THREE.MeshBasicMaterial).opacity = 0.38 + pulse * 0.2;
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
        {!resolved && <mesh ref={activityRing} position={[0, 0.035, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.62, 0.69, 32]} />
          <meshBasicMaterial color={color} transparent opacity={0.5} side={THREE.DoubleSide} />
        </mesh>}
        <group ref={pin} position={[0, 1.15, 0]}>
          {/* inverted cone apex-down */}
          <mesh position={[0, -0.55, 0]}>
            <coneGeometry args={[0.32, 1.1, 10]} />
            <meshStandardMaterial color={typeColor} roughness={0.45} transparent opacity={dim} />
          </mesh>
          <mesh>
            <sphereGeometry args={[0.45, 18, 14]} />
            <meshStandardMaterial
              color={typeColor}
              roughness={0.35}
              emissive={typeColor}
              emissiveIntensity={0.38}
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
      <fog attach="fog" args={[scene.fog, 32, 78]} />
      <ambientLight intensity={themeName === 'dark' ? 0.88 : 0.9} color={scene.ambient} />
      <hemisphereLight
        args={[scene.ambient, scene.ground, themeName === 'dark' ? 0.62 : 0.6]}
      />
      <directionalLight
        position={[18, 26, 14]}
        intensity={themeName === 'dark' ? 1.35 : 1.15}
        color={scene.sun}
        castShadow
        shadow-camera-left={-26}
        shadow-camera-right={26}
        shadow-camera-top={26}
        shadow-camera-bottom={-26}
        shadow-mapSize={[1024, 1024]}
      />
      {themeName === 'dark' && (
        <pointLight position={[8, 12, 8]} color={scene.accent} intensity={18} distance={36} decay={2} />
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
