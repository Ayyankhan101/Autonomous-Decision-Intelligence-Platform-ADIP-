/**
 * City Ops 3D scene (D.3). R3F, orthographic iso rig.
 * Streets from data/peshawarRoads.ts merged into 4 single-draw layers;
 * units run street routes (opsRouter); pins spin with HOLD/CONTENTION rings;
 * clusters at low zoom; no postprocessing; DPR clamped by Canvas owner.
 * StateCapture keeps the R3F root state in a module ref for imperative
 * re-framing (export/deep-link needs).
 */
import { useContext, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type RefObject } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Html, Line, ContactShadows, RoundedBox, Sky } from '@react-three/drei';
import { PESHAWAR_ROADS, ROAD_WIDTH, type RoadCls } from '../../data/peshawarRoads';
import { ZONE_GEO } from '../../data/peshawarZones';
import type { DecisionState, IncidentRecord, Resource } from '../../types/api';
import { mixHex, THEMES } from './opsTheme';
import { SceneStore, useOpsStore } from './opsStore';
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

function useSceneState<T>(selector: (state: ReturnType<typeof useOpsStore.getState>) => T) {
  const useStore = useContext(SceneStore);
  return useStore(selector);
}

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
  const host = useSceneState((s) => s.htmlHost);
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
  const store = useContext(SceneStore);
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
    const st = store.getState();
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
        store.setState({ zoom: camZoom });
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
        idx.push(L0, L1, R1, L0, R1, R0);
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
      { key: 'urban', cls: 'urban' as const, geo: buildRibbonLayer(() => true, (c) => ROAD_WIDTH[c] + 0.09), y: -0.07 },
      { key: 'casing', cls: 'casing' as const, geo: buildRibbonLayer(() => true, (c) => ROAD_WIDTH[c] + 0.04), y: -0.05 },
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
      <BikeLaneMarkings />
      <LaneDividers />
      <CrosswalkMarkings />
    </>
  );
}

/** Muted painted cycle lanes on a few mapped local streets; markings sit on the
 * road surface and do not create or alter any operational route. */
function BikeLaneMarkings() {
  const lanes = useMemo(() => PESHAWAR_ROADS
    .filter((way) => way.cls === 'tertiary' && way.pts.length >= 9)
    .filter((way) => way.pts.reduce((length, point, index) => index === 0 ? length : length + Math.hypot(point[0] - way.pts[index - 1][0], point[1] - way.pts[index - 1][1]), 0) > 1.8)
    .slice(0, 4)
    .map((way) => {
      const side = way.id % 2 ? 1 : -1;
      return way.pts.map(([x, z], index) => {
        const before = way.pts[Math.max(0, index - 1)];
        const after = way.pts[Math.min(way.pts.length - 1, index + 1)];
        const dx = after[0] - before[0];
        const dz = after[1] - before[1];
        const length = Math.hypot(dx, dz) || 1;
        return new THREE.Vector3(x - (dz / length) * 0.11 * side, -0.004, z + (dx / length) * 0.11 * side);
      });
    }), []);
  return <>{lanes.map((points, index) => <Line key={`cycle-lane-${index}`} points={points} color="#8aa995" lineWidth={0.7} transparent opacity={0.38} dashed dashSize={0.18} gapSize={0.22} />)}</>;
}

function LaneDividers() {
  const dividers = useMemo(() => {
    const majorRoads = new Set<RoadCls>(['trunk', 'primary']);
    return PESHAWAR_ROADS
    .filter((way) => majorRoads.has(way.cls) && way.pts.length >= 6)
    .slice(0, 7)
    .flatMap((way) => [-0.3, 0.3].map((side) => way.pts.map(([x, z], index) => {
      const before = way.pts[Math.max(0, index - 1)];
      const after = way.pts[Math.min(way.pts.length - 1, index + 1)];
      const dx = after[0] - before[0];
      const dz = after[1] - before[1];
      const length = Math.hypot(dx, dz) || 1;
      return new THREE.Vector3(x - (dz / length) * side, -0.006, z + (dx / length) * side);
    })));
  }, []);
  return <>{dividers.map((points, index) => <Line key={`lane-divider-${index}`} points={points} color="#e5dcc1" lineWidth={0.55} transparent opacity={0.58} dashed dashSize={0.22} gapSize={0.2} />)}</>;
}

function CrosswalkMarkings() {
  const crossings = useMemo(() => {
    type Node = { x: number; z: number; ways: Map<number, { angle: number; width: number }> };
    const nodes = new Map<string, Node>();
    const urbanRoads = new Set<RoadCls>(['trunk', 'primary', 'secondary', 'tertiary']);
    for (const way of PESHAWAR_ROADS) {
      if (!urbanRoads.has(way.cls)) continue;
      way.pts.forEach(([x, z], index) => {
        const before = way.pts[Math.max(0, index - 1)];
        const after = way.pts[Math.min(way.pts.length - 1, index + 1)];
        const key = `${x.toFixed(2)}:${z.toFixed(2)}`;
        const node = nodes.get(key) ?? { x, z, ways: new Map() };
        node.ways.set(way.id, { angle: Math.atan2(after[1] - before[1], after[0] - before[0]), width: DAY_ROAD_WIDTH[way.cls] });
        nodes.set(key, node);
      });
    }
    const selected: Array<{ x: number; z: number; angle: number; width: number }> = [];
    for (const node of nodes.values()) {
      const directions = [...node.ways.values()];
      let mainRoad: { angle: number; width: number } | undefined;
      for (let i = 0; i < directions.length && !mainRoad; i++) {
        for (const crossing of directions.slice(i + 1)) {
          if (Math.abs(Math.sin(directions[i].angle - crossing.angle)) > 0.48) {
            mainRoad = directions[i].width >= crossing.width ? directions[i] : crossing;
            break;
          }
        }
      }
      if (!mainRoad || Math.abs(node.x) > 13 || Math.abs(node.z) > 13) continue;
      if (selected.some((placed) => Math.hypot(placed.x - node.x, placed.z - node.z) < 2.2)) continue;
      selected.push({ x: node.x, z: node.z, angle: mainRoad.angle, width: mainRoad.width * 0.92 });
      if (selected.length >= 12) break;
    }
    return selected;
  }, []);
  const stripes = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    if (!stripes.current) return;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3(1, 1, 1);
    const rotation = new THREE.Quaternion();
    let index = 0;
    crossings.forEach((crossing) => {
      rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -crossing.angle);
      scale.z = crossing.width / 0.56;
      for (let stripe = -2; stripe <= 2; stripe++) {
        const along = stripe * 0.085;
        position.set(crossing.x + Math.cos(crossing.angle) * along, -0.02, crossing.z + Math.sin(crossing.angle) * along);
        matrix.compose(position, rotation, scale);
        stripes.current?.setMatrixAt(index++, matrix);
      }
    });
    stripes.current.instanceMatrix.needsUpdate = true;
  }, [crossings]);
  if (!crossings.length) return null;
  return <instancedMesh ref={stripes} args={[undefined, undefined, crossings.length * 5]}>
    <boxGeometry args={[0.042, 0.009, 0.56]} /><meshStandardMaterial color="#e8e4d4" roughness={0.92} />
  </instancedMesh>;
}

// ---------------------------------------------------------------- terrain

const GEO_SCALE = 95;
const GEO_LAT = 34.008;
const GEO_LON = 71.578;
const DAY_ROAD_WIDTH: Record<RoadCls, number> = {
  motorway: 1.7,
  trunk: 1.5,
  primary: 1.22,
  secondary: 0.82,
  tertiary: 0.56,
};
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

interface CityLot {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  zone: string;
  tower?: boolean;
  towerStyle?: 'spire' | 'mechanical';
}
interface CityTree { x: number; z: number; scale: number; kind: 'canopy' | 'evergreen' }
interface CityPlan {
  lots: CityLot[];
  signs: CityLot[];
  parks: Array<{ x: number; z: number; zone: string }>;
  trees: CityTree[];
}

/** City massing is seeded from the real zone footprints and leaves mapped OSM
 * street corridors clear. Operational entities still come only from the snapshot. */
function makeCityPlan(): CityPlan {
  const zones = ZONE_GEO.map((zone) => ({ ...zone, polygonXZ: zone.polygon.map(zoneXZ) }));
  const lots: CityLot[] = [];
  const signs: CityLot[] = [];
  const parks: CityPlan['parks'] = [];
  const trees: CityPlan['trees'] = [];
  let towerCount = 0;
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
        parks.push({ x: bx, z: bz, zone: zone.id });
        continue;
      }
      const tower = zone.id === 'central' && towerCount < 8 && seed % 9 === 0;
      if (tower) towerCount++;
      const centralScale = zone.id === 'central' ? 1.6 : 1;
      const lot: CityLot = {
        x: bx, z: bz,
        w: tower ? 0.56 + ((seed % 13) / 100) : 0.46 + (r % 0.34),
        d: tower ? 0.56 + (((seed >>> 4) % 13) / 100) : 0.46 + ((r * 7.31) % 0.34),
        h: tower ? 5.2 + (((seed >>> 8) % 100) / 100) * 2.1 : (0.58 + r * 1.12) * centralScale,
        zone: zone.id,
        tower,
        towerStyle: tower ? (seed % 2 ? 'spire' : 'mechanical') : undefined,
      };
      lots.push(lot);
      if (zone.id === 'central' && !tower && seed % 17 === 0 && signs.length < 7) signs.push(lot);
    }
  }
  // Place a restrained, deterministic tree row along mapped local streets.
  // Tree points stay outside the road corridor and clear nearby building lots.
  const treeRoads = new Set<RoadCls>(['primary', 'secondary', 'tertiary']);
  const candidates: CityTree[] = [];
  for (const way of PESHAWAR_ROADS) {
    if (!treeRoads.has(way.cls) || way.pts.length < 3) continue;
    const step = Math.max(8, Math.ceil((way.pts.length - 2) / 2));
    for (let i = step; i < way.pts.length - 1; i += step) {
      const [x, z] = way.pts[i];
      const [ax, az] = way.pts[i - 1];
      const [bx, bz] = way.pts[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const length = Math.hypot(dx, dz) || 1;
      const side = hashStr(`${way.id}:${i}`) % 2 ? 1 : -1;
      const offset = ROAD_WIDTH[way.cls] / 2 + 0.78;
      const tree = { x: x - (dz / length) * offset * side, z: z + (dx / length) * offset * side };
      if (!zones.some((zone) => pointInPolygon(tree.x, tree.z, zone.polygonXZ))) continue;
      const nearBuilding = lots.some((lot) =>
        Math.abs(tree.x - lot.x) < lot.w / 2 + 0.3 && Math.abs(tree.z - lot.z) < lot.d / 2 + 0.3,
      );
      if (nearBuilding || parks.some((park) => Math.hypot(tree.x - park.x, tree.z - park.z) < 0.9)) continue;
      const seed = hashStr(`${way.id}:${i}:tree`);
      candidates.push({
        ...tree,
        scale: 0.78 + ((seed % 100) / 100) * 0.34,
        kind: seed % 3 === 0 ? 'evergreen' : 'canopy',
      });
    }
  }
  // Greedy spacing both avoids clumps and caps the static scene cost.
  for (const tree of candidates) {
    if (trees.length >= 38) break;
    if (trees.some((placed) => Math.hypot(tree.x - placed.x, tree.z - placed.z) < 1.35)) continue;
    trees.push(tree);
  }
  return { lots, signs, parks, trees };
}

function UrbanFabric({ scene }: { scene: (typeof THEMES)['dark']['scene'] }) {
  const plan = useMemo(() => makeCityPlan(), []);
  const { lots, signs, parks, trees } = plan;
  const windows = useMemo(() => lots.flatMap((lot) => {
    const floors = Math.max(1, Math.floor(lot.h / 0.36));
    return Array.from({ length: floors }, (_, floor) => {
      const y = 0.2 + floor * 0.34;
      return [
        { x: lot.x - lot.w * 0.22, y, z: lot.z + lot.d / 2 + 0.012, sx: lot.w * 0.18, sy: 0.12, sz: 0.024, side: false, tower: lot.tower },
        { x: lot.x + lot.w * 0.22, y, z: lot.z + lot.d / 2 + 0.012, sx: lot.w * 0.18, sy: 0.12, sz: 0.024, side: false, tower: lot.tower },
        { x: lot.x + lot.w / 2 + 0.012, y, z: lot.z - lot.d * 0.22, sx: lot.d * 0.18, sy: 0.12, sz: 0.024, side: true, tower: lot.tower },
        { x: lot.x + lot.w / 2 + 0.012, y, z: lot.z + lot.d * 0.22, sx: lot.d * 0.18, sy: 0.12, sz: 0.024, side: true, tower: lot.tower },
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
      body.setColorAt(i, lot.tower ? new THREE.Color('#819bad') : colors.get(lot.zone) ?? new THREE.Color(scene.building));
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
      glass.setColorAt(i, new THREE.Color(window.tower ? '#c2d8e1' : scene.window));
    });
    body.instanceMatrix.needsUpdate = true;
    roof.instanceMatrix.needsUpdate = true;
    pad.instanceMatrix.needsUpdate = true;
    glass.instanceMatrix.needsUpdate = true;
    if (body.instanceColor) body.instanceColor.needsUpdate = true;
    if (roof.instanceColor) roof.instanceColor.needsUpdate = true;
  }, [lots, windows, colors, scene.building, scene.buildingRoof, scene.window]);

  if (!lots.length) return null;
  return (
    <>
      {parks.map((park, index) => <PocketPark key={`park-${index}`} x={park.x} z={park.z} scene={scene} />)}
      {parks.find((park) => park.zone === 'central') && <WelcomeBanner park={parks.find((park) => park.zone === 'central')!} />}
      <StreetTrees trees={trees} scene={scene} />
      <PublicRealm parks={parks} scene={scene} />
      <StorefrontSigns lots={signs} />
      {lots.filter((lot) => lot.tower).map((lot, index) => <TowerRoof key={`tower-roof-${index}`} lot={lot} scene={scene} />)}
      <instancedMesh ref={footprints} args={[undefined, undefined, lots.length]} receiveShadow>
        <boxGeometry args={[1, 1, 1]} /><meshStandardMaterial color="#1a2b40" roughness={0.92} />
      </instancedMesh>
      <instancedMesh ref={buildings} args={[undefined, undefined, lots.length]} castShadow receiveShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color={scene.building} roughness={0.88} metalness={0.04} emissive={scene.emissiveWindows ? scene.window : '#000000'} emissiveIntensity={scene.emissiveWindows ? 0.035 : 0} />
      </instancedMesh>
      <instancedMesh ref={rooftops} args={[undefined, undefined, lots.length]}>
        <boxGeometry args={[1, 1, 1]} /><meshStandardMaterial color={scene.buildingRoof} roughness={0.86} metalness={0.12} />
      </instancedMesh>
      <instancedMesh ref={facadeWindows} args={[undefined, undefined, windows.length]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color={scene.window} emissive={scene.emissiveWindows ? scene.window : '#000000'} emissiveIntensity={scene.emissiveWindows ? 0.075 : 0} roughness={0.42} metalness={0.08} />
      </instancedMesh>
    </>
  );
}

/** A small set of understated shop fascia boards makes the mapped blocks feel inhabited. */
function StorefrontSigns({ lots }: { lots: CityLot[] }) {
  const signs = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    if (!signs.current) return;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const colors = ['#5f8291', '#8d7657', '#567c70'];
    lots.forEach((lot, index) => {
      position.set(lot.x, Math.min(0.46, lot.h * 0.45), lot.z + lot.d / 2 + 0.016);
      scale.set(Math.min(0.34, lot.w * 0.56), 0.075, 0.022);
      matrix.compose(position, rotation, scale);
      signs.current?.setMatrixAt(index, matrix);
      signs.current?.setColorAt(index, new THREE.Color(colors[index % colors.length]));
    });
    signs.current.instanceMatrix.needsUpdate = true;
    if (signs.current.instanceColor) signs.current.instanceColor.needsUpdate = true;
  }, [lots]);
  if (!lots.length) return null;
  return <instancedMesh ref={signs} args={[undefined, undefined, lots.length]}>
    <boxGeometry args={[1, 1, 1]} /><meshStandardMaterial roughness={0.78} metalness={0.04} />
  </instancedMesh>;
}

function TowerRoof({ lot, scene }: { lot: CityLot; scene: (typeof THEMES)['dark']['scene'] }) {
  return <group position={[lot.x, lot.h + 0.07, lot.z]}>
    <mesh position={[0, 0.17, 0]} castShadow>
      <boxGeometry args={[lot.w * 0.58, 0.32, lot.d * 0.58]} />
      <meshStandardMaterial color="#718795" roughness={0.66} metalness={0.12} />
    </mesh>
    {lot.towerStyle === 'spire' ? <>
      <mesh position={[0, 0.52, 0]}><cylinderGeometry args={[0.018, 0.035, 0.42, 6]} /><meshStandardMaterial color="#5e7482" metalness={0.38} roughness={0.55} /></mesh>
      <mesh position={[0, 0.43, 0]}><boxGeometry args={[lot.w * 0.34, 0.1, lot.d * 0.34]} /><meshStandardMaterial color={scene.window} roughness={0.35} metalness={0.18} /></mesh>
    </> : <>
      <mesh position={[-lot.w * 0.13, 0.39, 0]}><boxGeometry args={[lot.w * 0.2, 0.12, lot.d * 0.2]} /><meshStandardMaterial color="#9aa8ae" roughness={0.82} /></mesh>
      <mesh position={[lot.w * 0.13, 0.39, 0]}><boxGeometry args={[lot.w * 0.2, 0.12, lot.d * 0.2]} /><meshStandardMaterial color="#9aa8ae" roughness={0.82} /></mesh>
    </>}
  </group>;
}

function WelcomeBanner({ park }: { park: { x: number; z: number } }) {
  return <group position={[park.x, -0.04, park.z - 0.31]}>
    {[-0.31, 0.31].map((x) => <mesh key={x} position={[x, 0.34, 0]}>
      <cylinderGeometry args={[0.014, 0.02, 0.68, 6]} /><meshStandardMaterial color="#697d87" metalness={0.24} roughness={0.68} />
    </mesh>)}
    <mesh position={[0, 0.55, 0]}><boxGeometry args={[0.62, 0.2, 0.025]} /><meshStandardMaterial color="#294557" roughness={0.82} /></mesh>
    <mesh position={[0, 0.66, 0.016]}><boxGeometry args={[0.62, 0.018, 0.012]} /><meshStandardMaterial color="#668d7b" roughness={0.85} /></mesh>
    <OpsHtml position={[0, 0.55, 0.02]} center style={{ pointerEvents: 'none' }}>
      <div className="rounded-sm border border-slate-500/50 bg-[#172a38]/95 px-2 py-1 font-sans text-[9px] font-semibold tracking-[0.12em] text-slate-100 shadow-sm">
        WELCOME TO PESHAWAR
      </div>
    </OpsHtml>
  </group>;
}

function DaySky() {
  return <>
    <Sky distance={450000} sunPosition={[95, 125, 80]} turbidity={4.1} rayleigh={1.7} mieCoefficient={0.003} mieDirectionalG={0.78} />
    <group position={[-16, 12, -9]}>
      <CloudPuff position={[-0.6, 0, 0]} scale={[1.5, 0.23, 0.58]} />
      <CloudPuff position={[0.35, 0.08, 0.12]} scale={[1.05, 0.28, 0.7]} />
      <CloudPuff position={[1.05, -0.02, -0.06]} scale={[0.82, 0.2, 0.55]} />
    </group>
    <group position={[17, 15, -5]}>
      <CloudPuff position={[-0.6, 0, 0]} scale={[1.25, 0.2, 0.62]} />
      <CloudPuff position={[0.25, 0.06, 0.08]} scale={[0.98, 0.25, 0.72]} />
      <CloudPuff position={[0.9, 0, -0.06]} scale={[0.7, 0.18, 0.5]} />
    </group>
  </>;
}

function CloudPuff({ position, scale }: { position: [number, number, number]; scale: [number, number, number] }) {
  return <mesh position={position} scale={scale}>
    <sphereGeometry args={[1, 12, 8]} />
    <meshBasicMaterial color="#ffffff" transparent opacity={0.58} depthWrite={false} fog={false} />
  </mesh>;
}

function PocketPark({ x, z, scene }: { x: number; z: number; scene: (typeof THEMES)['dark']['scene'] }) {
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, -0.075, 0]} receiveShadow>
        <boxGeometry args={[0.82, 0.06, 0.82]} />
        <meshStandardMaterial color={scene.tree} roughness={0.95} />
      </mesh>
      {[-0.24, 0.22].map((offset, index) => <group key={offset} position={[offset, 0, offset * -0.65]} scale={index === 0 ? 0.9 : 1.08}>
        <mesh position={[0, 0.16, 0]}>
          <cylinderGeometry args={[0.035, 0.045, 0.32, 6]} />
          <meshStandardMaterial color={scene.trunk} roughness={1} />
        </mesh>
        {index === 0
          ? <mesh position={[0, 0.42, 0]}><icosahedronGeometry args={[0.22, 1]} /><meshStandardMaterial color="#47765d" roughness={0.95} /></mesh>
          : <mesh position={[0, 0.4, 0]}><coneGeometry args={[0.19, 0.46, 7]} /><meshStandardMaterial color="#3b694f" roughness={0.95} /></mesh>}
      </group>)}
      <group position={[0.02, 0, 0.27]}>
        <mesh position={[0, 0.16, 0]}><boxGeometry args={[0.38, 0.045, 0.12]} /><meshStandardMaterial color="#816b50" roughness={0.9} /></mesh>
        <mesh position={[0, 0.24, -0.045]}><boxGeometry args={[0.38, 0.16, 0.035]} /><meshStandardMaterial color="#816b50" roughness={0.9} /></mesh>
        {[-0.14, 0.14].map((x) => <mesh key={x} position={[x, 0.08, 0]}><boxGeometry args={[0.025, 0.16, 0.035]} /><meshStandardMaterial color="#637587" roughness={0.8} /></mesh>)}
      </group>
      <group position={[-0.31, 0.015, 0.31]}>
        <mesh position={[0, 0.1, 0]}><cylinderGeometry args={[0.045, 0.055, 0.18, 7]} /><meshStandardMaterial color="#526875" roughness={0.82} /></mesh>
        <mesh position={[0, 0.2, 0]}><cylinderGeometry args={[0.052, 0.052, 0.025, 7]} /><meshStandardMaterial color="#84949a" roughness={0.75} /></mesh>
      </group>
    </group>
  );
}

/** Low-poly roadside canopy, instanced to keep the streetscape inexpensive. */
function StreetTrees({ trees, scene }: { trees: CityTree[]; scene: (typeof THEMES)['dark']['scene'] }) {
  const trunk = useRef<THREE.InstancedMesh>(null);
  const canopy = useRef<THREE.InstancedMesh>(null);
  const evergreen = useRef<THREE.InstancedMesh>(null);
  const broadleafCount = trees.filter((tree) => tree.kind === 'canopy').length;
  const evergreenCount = trees.length - broadleafCount;
  useLayoutEffect(() => {
    if (!trunk.current || (broadleafCount > 0 && !canopy.current) || (evergreenCount > 0 && !evergreen.current)) return;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    let canopyIndex = 0;
    let evergreenIndex = 0;
    trees.forEach((tree, index) => {
      const height = 0.68 * tree.scale;
      position.set(tree.x, height * 0.42 - 0.16, tree.z);
      scale.set(0.045 * tree.scale, height * 0.72, 0.045 * tree.scale);
      matrix.compose(position, rotation, scale);
      trunk.current?.setMatrixAt(index, matrix);
      if (tree.kind === 'evergreen') {
        position.set(tree.x, height * 0.95 - 0.16, tree.z);
        scale.set(0.29 * tree.scale, 0.68 * tree.scale, 0.29 * tree.scale);
        matrix.compose(position, rotation, scale);
        evergreen.current?.setMatrixAt(evergreenIndex, matrix);
        evergreen.current?.setColorAt(evergreenIndex++, new THREE.Color(index % 2 ? '#466e55' : '#3f674e'));
      } else {
        position.set(tree.x, height * 1.03 - 0.16, tree.z);
        scale.set(0.34 * tree.scale, 0.3 * tree.scale, 0.34 * tree.scale);
        matrix.compose(position, rotation, scale);
        canopy.current?.setMatrixAt(canopyIndex, matrix);
        canopy.current?.setColorAt(canopyIndex++, new THREE.Color(index % 2 ? '#557d61' : '#47745a'));
      }
    });
    trunk.current.instanceMatrix.needsUpdate = true;
    if (canopy.current) {
      canopy.current.instanceMatrix.needsUpdate = true;
      if (canopy.current.instanceColor) canopy.current.instanceColor.needsUpdate = true;
    }
    if (evergreen.current) {
      evergreen.current.instanceMatrix.needsUpdate = true;
      if (evergreen.current.instanceColor) evergreen.current.instanceColor.needsUpdate = true;
    }
  }, [trees, broadleafCount, evergreenCount]);
  if (!trees.length) return null;
  return <>
    <instancedMesh ref={trunk} args={[undefined, undefined, trees.length]} castShadow receiveShadow>
      <cylinderGeometry args={[1, 1.15, 1, 6]} /><meshStandardMaterial color={scene.trunk} roughness={1} />
    </instancedMesh>
    {broadleafCount > 0 && <instancedMesh ref={canopy} args={[undefined, undefined, broadleafCount]} castShadow receiveShadow>
      <icosahedronGeometry args={[1, 1]} /><meshStandardMaterial color="#4c7659" roughness={0.96} />
    </instancedMesh>}
    {evergreenCount > 0 && <instancedMesh ref={evergreen} args={[undefined, undefined, evergreenCount]} castShadow receiveShadow>
      <coneGeometry args={[1, 1, 7]} /><meshStandardMaterial color="#416d50" roughness={0.96} />
    </instancedMesh>}
  </>;
}

/** A few compact bicycle stands and bus shelters in existing planted pockets. */
function PublicRealm({ parks, scene }: { parks: Array<{ x: number; z: number }>; scene: (typeof THEMES)['dark']['scene'] }) {
  const stops = parks.filter((_, index) => index % 3 === 1).slice(0, 2);
  const bicycleParks = parks.filter((_, index) => index % 2 === 0).slice(0, 4);
  return <>
    {bicycleParks.map((park, index) => <BicycleStand key={`bikes-${index}`} x={park.x} z={park.z} scale={0.72} />)}
    {stops.map((park, index) => <BusStop key={`stop-${index}`} x={park.x} z={park.z} scene={scene} />)}
  </>;
}

function BicycleStand({ x, z, scale = 1 }: { x: number; z: number; scale?: number }) {
  return <group position={[x + 0.02, -0.055, z - 0.02]} scale={scale}>
    <mesh position={[0, 0.045, 0]}><boxGeometry args={[0.52, 0.025, 0.035]} /><meshStandardMaterial color="#687c8b" metalness={0.4} roughness={0.65} /></mesh>
    {[-0.18, 0, 0.18].map((offset) => <group key={offset} position={[offset, 0, 0]}>
      <mesh position={[0, 0.14, 0]}><torusGeometry args={[0.105, 0.012, 5, 10, Math.PI]} /><meshStandardMaterial color="#8195a0" metalness={0.42} roughness={0.58} /></mesh>
      <Bicycle color={offset === 0 ? '#557e74' : '#8a9baa'} />
    </group>)}
    <mesh position={[0.31, 0.12, -0.16]}><cylinderGeometry args={[0.035, 0.04, 0.16, 7]} /><meshStandardMaterial color="#5a6873" roughness={0.85} /></mesh>
  </group>;
}

function Bicycle({ color }: { color: string }) {
  return <group position={[0, 0.08, 0.02]} rotation={[0, Math.PI / 2, 0]} scale={0.54}>
    {[-0.31, 0.31].map((x) => <mesh key={x} position={[x, 0.16, 0]}>
      <torusGeometry args={[0.145, 0.016, 5, 12]} /><meshStandardMaterial color="#26343e" roughness={0.82} />
    </mesh>)}
    <Line points={[[-0.31, 0.16, 0], [-0.1, 0.37, 0], [0.03, 0.16, 0], [-0.31, 0.16, 0]]} color={color} lineWidth={1.5} />
    <Line points={[[0.03, 0.16, 0], [0.22, 0.38, 0], [-0.1, 0.37, 0]]} color={color} lineWidth={1.5} />
    <Line points={[[-0.1, 0.37, 0], [-0.16, 0.44, 0], [-0.04, 0.44, 0]]} color="#34434c" lineWidth={2} />
    <Line points={[[0.22, 0.38, 0], [0.29, 0.45, 0], [0.34, 0.45, 0]]} color="#34434c" lineWidth={2} />
    <Line points={[[0.03, 0.16, 0], [0.03, 0.27, 0]]} color="#7d8d95" lineWidth={1.2} />
  </group>;
}

function BusStop({ x, z, scene }: { x: number; z: number; scene: (typeof THEMES)['dark']['scene'] }) {
  return <group position={[x - 0.25, -0.04, z + 0.2]}>
    <mesh position={[0, 0.33, 0]}><boxGeometry args={[0.66, 0.045, 0.32]} /><meshStandardMaterial color="#677c8e" metalness={0.25} roughness={0.72} /></mesh>
    {[-0.29, 0.29].map((side) => <mesh key={side} position={[side, 0.16, 0]}><boxGeometry args={[0.035, 0.32, 0.28]} /><meshStandardMaterial color="#65798a" metalness={0.25} roughness={0.7} /></mesh>)}
    <mesh position={[0, 0.12, -0.08]}><boxGeometry args={[0.38, 0.055, 0.1]} /><meshStandardMaterial color="#806b51" roughness={0.9} /></mesh>
    <mesh position={[0.35, 0.29, 0.1]}><boxGeometry args={[0.06, 0.28, 0.04]} /><meshStandardMaterial color={scene.accent} roughness={0.7} /></mesh>
  </group>;
}

function Streetlights() {
  const positions = useMemo(() => {
    const points: Array<{ x: number; z: number }> = [];
    const eligibleRoads = new Set<RoadCls>(['trunk', 'primary']);
    for (const way of PESHAWAR_ROADS) {
      if (!eligibleRoads.has(way.cls) || way.pts.length < 4) continue;
      const i = Math.floor((way.pts.length - 1) / 2);
      const [x, z] = way.pts[i];
      const [ax, az] = way.pts[i - 1];
      const [bx, bz] = way.pts[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const length = Math.hypot(dx, dz) || 1;
      const side = (i % 2 ? 1 : -1) * 0.76;
      const px = x - (dz / length) * side;
      const pz = z + (dx / length) * side;
      if (Math.abs(px) < 13 && Math.abs(pz) < 13 && points.every((p) => Math.hypot(p.x - px, p.z - pz) > 4.2) && points.length < 10) points.push({ x: px, z: pz });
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
      <boxGeometry args={[0.09, 0.04, 0.06]} /><meshStandardMaterial color="#c8c3a8" emissive="#c8c3a8" emissiveIntensity={0.16} roughness={0.55} />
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
  const heatOn = useSceneState((s) => s.heatOn);
  const showLabels = useSceneState((s) => s.layers.zones);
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
        <Line points={boundary.points} color={ZONE_TINT[zone] ?? scene.accent} lineWidth={0.85} transparent opacity={opacity * 0.48} />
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
  const zoneFocus = useSceneState((s) => s.zoneFocus);
  const showZones = useSceneState((s) => s.layers.zones);
  const showBuildings = useSceneState((s) => s.layers.buildings);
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
    if (red.current) red.current.emissiveIntensity = active ? (reducedMotion ? 0.65 : alternating ? 1.2 : 0.18) : 0.1;
    if (blue.current) blue.current.emissiveIntensity = active ? (reducedMotion ? 0.65 : alternating ? 0.18 : 1.2) : 0.1;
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
          emissiveIntensity={0.4}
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
          <meshStandardMaterial color={pulseColor} emissive={pulseColor} emissiveIntensity={1.25} toneMapped={false} transparent opacity={dim} />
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
  const select = useSceneState((s) => s.select);
  const selected = useSceneState((s) => s.selection?.kind === 'resource' && s.selection.id === res.resource_id);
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
        scale={theme === 'light' ? 0.62 : dim < 1 ? 1.35 : 1.6}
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
  const select = useSceneState((s) => s.select);
  const selected = useSceneState((s) => s.selection?.kind === 'incident' && s.selection.id === inc.incident_id);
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

  const label = `${inc.incident_id} · ${INCIDENT_TYPE_LABEL[inc.incident_type]}`;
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
  const focusAt = useSceneState((s) => s.focusAt);
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 1.0, 0]}>
        <sphereGeometry args={[0.85, 16, 12]} />
        <meshStandardMaterial
          color={theme === 'dark' ? '#00e5ff' : '#2266ff'}
          emissive={theme === 'dark' ? '#00e5ff' : '#2266ff'}
          emissiveIntensity={0.32}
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
  const themeName = useSceneState((s) => s.themeName);
  const zoom = useSceneState((s) => s.zoom);
  const search = useSceneState((s) => s.search);
  const zoneFocus = useSceneState((s) => s.zoneFocus);
  const layers = useSceneState((s) => s.layers);
  const resourceTypes = useSceneState((s) => s.resourceTypes);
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
      <DaySky />
      <fog attach="fog" args={[scene.fog, 68, 150]} />
      <ambientLight intensity={1.08} color={scene.ambient} />
      <hemisphereLight
        args={[scene.ambient, scene.ground, 0.8]}
      />
      <directionalLight
        position={[-24, 34, -16]}
        intensity={2.05}
        color={scene.sun}
        castShadow
        shadow-camera-left={-26}
        shadow-camera-right={26}
        shadow-camera-top={26}
        shadow-camera-bottom={-26}
        shadow-mapSize={[1024, 1024]}
      />
      <IsoRig />

      <Terrain scene={scene} openCounts={openCounts} availableByZone={availableByZone} />
      <Roads scene={scene} />

      {/* entities */}
      {layers.resources && snapshot.resources.filter((r) => resourceTypes[r.type]).map((r) => (
        <UnitVehicle
          key={r.resource_id}
          res={snapshot.state?.feed_mode === 'mock' ? r : { ...r, assigned_incident_id: null }}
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

      {themeName === 'dark' && <ContactShadows
        position={[0, -0.15, 0]}
        scale={44}
        resolution={1024}
        blur={2.4}
        opacity={0.35}
        frames={1}
      />}
    </>
  );
}
