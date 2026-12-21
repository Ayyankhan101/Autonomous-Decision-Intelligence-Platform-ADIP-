import { AmbientTraffic } from './AmbientTraffic';
import {IncidentEffects} from './IncidentEffects'
import { useEffect, useMemo, useRef, type ComponentProps, type RefObject } from 'react';
import {Ambulance,Truck,Shield,LifeBuoy,TrafficCone,Flame,Waves,Car,TrafficCone as Congestion} from 'lucide-react'
import {UrbanGeometry} from './UrbanGeometry'
import {useTravel,type Journey} from './journeys'
import {streets} from '../../data/streets'
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Html, Line, RoundedBox, Sky } from '@react-three/drei';
import { type RoadCls } from '../../data/peshawarRoads';
import { ZONE_GEO } from '../../data/peshawarZones';
import type { DecisionRecord, IncidentRecord, Resource } from '../../types/api';
import { ATMOSPHERES, type Atmosphere, mixHex, THEMES } from './opsTheme';
import { useOpsStore } from './opsStore';
import {
  entityPos,
  projectLL,
  PRIORITY_META,
  RESOURCE_STATUS_META,
  RESOURCE_TYPE_LABEL,
  INCIDENT_TYPE_LABEL,

  zoneCentroidXZ,
  type OpsSnapshot,
} from './opsData';
import { pointAlong, nearbyStreet } from './opsRouter';
import { latestDecisionByIncident } from '../../lib/decisions';
import { approachZoom, useReducedMotion } from './opsSceneUtil';

// ---------------------------------------------------------------- helpers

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
  return 'o'+st.resetIndex;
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

// Blend only between consecutive server samples. Never extrapolate, cut
// corners or advance the displayed phase from a render frame.
function useRoadPose(journey?: Journey) {
  const travel = useTravel();
  const reduced = useReducedMotion();
  const pose = useRef(journey?.point);
  const sample = useRef({key:'',from:0,to:0,elapsed:0,distance:0});
  const key = [travel?.execution?.session,journey?.id,journey?.decision,journey?.reason].join('/');
  useFrame((_,dt)=>{
    if (!journey?.track || journey.source!=='Simulation' || !travel?.running || reduced ||
        (journey.reason!=='travelling' && journey.reason!=='returning')) {
      pose.current=journey?.point;
      sample.current.key='';
      return;
    }
    const s=sample.current;
    const target=journey.track.total*(journey.progress??0);
    if(s.key!==key || target<s.to){
      s.key=key;
      s.from=s.to=s.distance=target;
    }else if(target!==s.to){
      s.from=s.distance;
      s.to=target;
      s.elapsed=0;
    }
    s.elapsed=Math.min(1.4,s.elapsed+dt);
    s.distance=s.from+(s.to-s.from)*s.elapsed/1.4;
    pose.current=pointAlong(journey.track,s.distance);
  },-2);
  return pose;
}

function IsoRig() {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as
    | { target: THREE.Vector3; update: () => void; addEventListener:(event:string,cb:()=>void)=>void;removeEventListener:(event:string,cb:()=>void)=>void }
    | null;
  const following=useOpsStore(s=>s.following)
  const pose=useRoadPose(useTravel()?.journeys.get(following??''))
  const lift=useRef<{original:number}|null>(null)
  const orbitRef=useRef(new THREE.Spherical())
  const reduced=useReducedMotion()
  const resetIndex=useRef(useOpsStore.getState().resetIndex)
  const invalidate=useThree(s=>s.invalidate)
  useEffect(()=>useOpsStore.subscribe((state,prev)=>{
    if(state.zoom!==prev.zoom||state.focusPoint!==prev.focusPoint||state.zoneFocus!==prev.zoneFocus||state.resetIndex!==prev.resetIndex)invalidate()
  }),[invalidate])
  const zoomGoal = useRef(56);
  const lastCamZoom = useRef(56);
  const lastKey = useRef('\u0000init');
  const tweenZoom = useRef(false);
  const tweenTarget = useRef(false);
  useEffect(()=>{
    const interrupt=()=>{
      lift.current=null
      tweenTarget.current=false
      tweenZoom.current=false
      useOpsStore.setState({following:null})
    }
    controls?.addEventListener('start',interrupt)
    return ()=>controls?.removeEventListener('start',interrupt)
  },[controls])

  useFrame((_, dtRaw) => {
    const st = useOpsStore.getState();
    if(resetIndex.current!==st.resetIndex){
      lift.current=null
      resetIndex.current=st.resetIndex
      camera.position.set(23,27,44)
      controls?.target.set(0,0,0)
      controls?.update()
    }
    const dt = Math.min(0.2, dtRaw);

    // Look down into narrow streets while tracking. Restore the presenter's
    // previous tilt on arrival, unless an orbit gesture interrupted the shot.
    if(controls && !reduced && (following || lift.current)){
      const orbit=orbitRef.current
      orbit.setFromVector3(_target.copy(camera.position).sub(controls.target))
      if(!lift.current) lift.current={original:orbit.phi}
      const goal=following?Math.min(.43,lift.current.original):lift.current.original
      if(Math.abs(orbit.phi-goal)>.001){
        orbit.phi=THREE.MathUtils.damp(orbit.phi,goal,6,dt)
        camera.position.setFromSpherical(orbit).add(controls.target)
        controls.update()
        invalidate()
      }else if(!following) lift.current=null
    }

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
    const point=pose.current;
    if (point) tweenTarget.current=true;
    if (controls && tweenTarget.current && controls.target) {
      const d = point?_desired.set(point.x,0,point.z):desiredTarget(st);
      _target.copy(controls.target);
      const k = 1 - Math.exp(-(point?22:5) * dt);
      _target.lerp(d, k);
      if (_target.distanceTo(d) < 0.0002) {
        _target.copy(d);
        tweenTarget.current = false;
      }
      camera.position.add(_target).sub(controls.target);
      controls.target.copy(_target);
      controls.update();
    }
    if(tweenZoom.current||tweenTarget.current)invalidate()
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

  for (const way of streets) {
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
  const far=useOpsStore(s=>s.zoom<135)
  const layers = useMemo(() => {
    const majors = new Set<RoadCls>(['motorway', 'trunk', 'primary']);
    return [
      { key: 'urban', cls: 'urban' as const, geo: buildRibbonLayer(() => true, (c) => DAY_ROAD_WIDTH[c] + 0.008), y: -0.002 },
      { key: 'casing', cls: 'casing' as const, geo: buildRibbonLayer(() => true, (c) => DAY_ROAD_WIDTH[c] + 0.003), y: -0.0015 },
      { key: 'surface', cls: 'surface' as const, geo: buildRibbonLayer(() => true, (c) => DAY_ROAD_WIDTH[c]), y: -0.0008 },
      { key: 'centre', cls: 'centre' as const, geo: buildRibbonLayer((c) => majors.has(c), () => 0.001), y: 0 },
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
          l.geo && (!far||l.key==='surface') && (
            <mesh
              key={l.key}
              geometry={l.geo.geometry}
              position={[0, l.y, 0]}
              renderOrder={l.cls === 'urban' ? 0 : 1}
            >
              <meshBasicMaterial color={colors[l.key]}/>
            </mesh>
          ),
      )}
    </>
  );
}

const DAY_ROAD_WIDTH: Record<RoadCls,number> = {motorway:.031,trunk:.024,primary:.018,secondary:.014,tertiary:.01,local:.006}
const ZONE_TINT: Record<string, string> = {
  central: '#22d3ee', north: '#3b82f6', south: '#22c55e', east: '#f59e0b', west: '#818cf8',
};
function zoneXZ([lat,lon]:[number,number]){return projectLL(lat,lon)}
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
  const showLabels = useOpsStore((s) => s.layers.zones && s.zoom<300);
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
    return { fill: new THREE.ShapeGeometry(shape), points: [...pts.map(([x, z]) => new THREE.Vector3(x, 0.001, z)), new THREE.Vector3(pts[0][0], 0.015, pts[0][1])] };
  }, [zoneGeo]);

  return (
    <group>
      {boundary && <>
        <mesh geometry={boundary.fill} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.0025, 0]}>
          <meshBasicMaterial color={padColor} transparent opacity={opacity * 0.23} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
        <Line points={boundary.points} color={ZONE_TINT[zone] ?? scene.accent} lineWidth={0.85} transparent opacity={opacity * 0.48} />
      </>}
      {showLabels && <OpsHtml position={[c.x, 0.05, c.z]} center style={{ pointerEvents: 'none',transform:'translateY(-52px)' }}>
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
      position.setY(i, Math.min(0,relief)*Math.max(0,Math.max(Math.abs(x),Math.abs(z))-14));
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
      <mesh geometry={ground} position={[0, -0.003, 0]} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.96} metalness={0.015} />
      </mesh>
      {showBuildings && <UrbanGeometry dusk={scene.emissiveWindows}/>}
      {showBuildings && <group position={[-.28,0,.095]} scale={.024}>
        <PocketPark x={0} z={0} scene={scene}/>
        <PublicRealm parks={[{x:-.85,z:0},{x:.92,z:0}]} scene={scene}/>
      </group>}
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


const unitIcons={ambulance:Ambulance,fire_truck:Truck,police_unit:Shield,flood_response_unit:LifeBuoy,traffic_management_unit:TrafficCone}
function UnitVehicle({res,journey,dimmed,reducedMotion}:{res:Resource;journey?:Journey;dimmed:boolean;reducedMotion:boolean}){
 const select=useOpsStore(s=>s.select)
 const selected=useOpsStore(s=>s.selection?.kind==='resource'&&s.selection.id===res.resource_id)
 const incidentRoute=useOpsStore(s=>!!journey?.incident && s.selection?.kind==='incident' && s.selection.id===journey.incident)
 const detail=useOpsStore(s=>s.zoom>850)
 const origin=journey?.point??entityPos(res.lat,res.lon,res.zone,res.resource_id,.006)
 const root=useRef<THREE.Group>(null)
 const track=journey?.track
 const target=(journey?.progress??0)*(track?.total??0)
 const distance=useRef(target)
 const pose=useRoadPose(journey)
 const following=useOpsStore(s=>s.following===res.resource_id)
 const highlighted=following||selected||incidentRoute
 const path=useMemo(()=>track?.path.map(p=>new THREE.Vector3(p.x,.0025,p.z)),[track])
 useFrame((_,dt)=>{
 const g=root.current
 if(!g)return
 if(journey?.source==='Simulation' && pose.current){
   const p=pose.current
   g.position.set(p.x,0,p.z)
   g.rotation.y=p.heading
   return
 }
 if(!track || !journey?.point){
 distance.current=0;g.position.set(origin.x,0,origin.z);g.rotation.y=journey?.point?.heading??0;return
 }
 distance.current=reducedMotion||target<distance.current?target:THREE.MathUtils.damp(distance.current,target,22,Math.min(.1,dt))
 const p=pointAlong(track,distance.current)
 g.position.set(p.x,0,p.z)
 g.rotation.y=p.heading
 })
 const Icon=unitIcons[res.type],meta=RESOURCE_STATUS_META[res.status]
 const inspect=()=>select({kind:'resource',id:res.resource_id})
 return <>
 {path && <>{highlighted&&<Line points={path} color="#08132b" lineWidth={8}/>}<Line points={path} color={highlighted?'#71f0fc':'#067492'} lineWidth={highlighted?4.5:2.5} dashed={journey?.source==='Street sketch'} dashSize={.018} gapSize={.007}/>
 <mesh position={path[0]}><sphereGeometry args={[.002,8,6]}/><meshBasicMaterial color="#284b76"/></mesh>
 <mesh position={path[path.length-1]}><sphereGeometry args={[.002,8,6]}/><meshBasicMaterial color="#fa9638"/></mesh></>}
 <group ref={root}>
 {detail&&following&&<mesh rotation={[-Math.PI/2,0,0]} position={[0,.0003,0]}><ringGeometry args={[.006,.0065,36]}/><meshBasicMaterial color="#22d3ee"/></mesh>}
 {detail && <group scale={res.type==='fire_truck'?[.0045,.0045,.008]:[.0036,.0036,.0052]} onClick={e=>{e.stopPropagation();inspect()}}>
 <UnitBody type={res.type} beacon={meta.color} active={!!journey && (journey.source!=='Simulation'||['dispatched','travelling','arrived','responding'].includes(journey.reason??''))} reducedMotion={reducedMotion}/>
 </group>}
 <OpsHtml center position={[0,detail?.015:0,0]}>
 <button className="city-beacon" aria-label={res.resource_id+' · '+meta.label} title={RESOURCE_TYPE_LABEL[res.type]+' · '+res.resource_id+' · '+meta.label} aria-pressed={selected} style={{color:highlighted?'#a8f2fa':meta.color,opacity:dimmed?.36:1,transform:detail&&highlighted?'translateY(-13px)':undefined}} onClick={inspect}><Icon size={14}/>{(selected||following)&&res.resource_id}</button>
 </OpsHtml>
 </group></>
}

const categoryIcons={accident:Car,fire:Flame,traffic_spike:Congestion,flood:Waves}
function IncidentPin({inc,decision,reducedMotion,dimmed}:{inc:IncidentRecord;decision?:DecisionRecord;reducedMotion:boolean;dimmed:boolean}){
 const {x,z}=entityPos(inc.lat,inc.lon,inc.zone,inc.incident_id)
 const responding=useTravel()?.execution?.units.some(unit=>unit.incident_id===inc.incident_id && unit.phase==='responding');
 const street=useMemo(()=>inc.incident_type==='accident'||inc.incident_type==='traffic_spike'?nearbyStreet({x,z}):null,[x,z,inc.incident_type])
 const selected=useOpsStore(s=>s.selection?.kind==='incident'&&s.selection.id===inc.incident_id)
 const store=useOpsStore.getState
 const Icon=categoryIcons[inc.incident_type]
 const color=inc.lifecycle==='resolved'?'#64748b':decision?.priority?PRIORITY_META[decision.priority].color:'#cbd5e1'
 const detail=useOpsStore(s=>s.zoom>160)
 return <group position={[x,0,z]}>
 {responding && (detail||selected) && <mesh position={[0,.0015,0]} rotation={[-Math.PI/2,0,0]}><ringGeometry args={[.036,.038,48]}/><meshBasicMaterial color="#81e4dd" transparent opacity={.8}/></mesh>}
 {inc.lifecycle!=='resolved' && (detail||selected) && <group position={[street?street.x-x:0,0,street?street.z-z:0]} rotation={[0,street?.heading??0,0]}><IncidentEffects x={x} z={z} category={inc.incident_type} paused={reducedMotion} color={color}/></group>}
 <OpsHtml center position={[0,detail?.062:0,0]}>
 <button className="city-beacon incident-beacon" title={inc.incident_id+' · '+INCIDENT_TYPE_LABEL[inc.incident_type]+' · '+(decision?.state??inc.lifecycle)} style={{color,opacity:dimmed?.45:1}} aria-pressed={selected} onClick={()=>{store().select({kind:'incident',id:inc.incident_id});useOpsStore.setState({focusPoint:{x,z},zoom:2400,following:null})}}>
 <Icon size={16}/>{selected?inc.incident_id:inc.lifecycle!=='resolved'&&decision?.priority==='CRITICAL'?'!':''}</button>
 </OpsHtml>
 </group>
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
      <mesh position={[0,.04,0]}>
        <sphereGeometry args={[.08, 10, 6]} />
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
      <OpsHtml position={[0, .1, 0]} center>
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

export function OpsScene({ snapshot, atmosphere, ambientTraffic }: { snapshot: OpsSnapshot; atmosphere:Atmosphere; ambientTraffic:boolean }) {
  const themeName = useOpsStore((s) => s.themeName);
  const zoom = useOpsStore((s) => s.zoom);
  const search = useOpsStore((s) => s.search);
  const zoneFocus = useOpsStore((s) => s.zoneFocus);
  const layers = useOpsStore((s) => s.layers);
  const resourceTypes = useOpsStore((s) => s.resourceTypes);
  const travel=useTravel()
  const reducedMotion = useReducedMotion() || !travel?.running;
  const located=(item:IncidentRecord|Resource)=>snapshot.state?.feed_mode!=='live'||(item.lat!=null&&item.lon!=null)
  const pins=useMemo(()=>snapshot.incidents.filter(i=>snapshot.state?.feed_mode!=='live'||(i.lat!=null&&i.lon!=null)),[snapshot.incidents,snapshot.state?.feed_mode])
  const invalidate=useThree(s=>s.invalidate)
  const trafficVisible=ambientTraffic && zoom>240 && !reducedMotion;
  const moving= trafficVisible || !reducedMotion && ((zoom>160 && pins.some(i=>i.lifecycle!=='resolved')) || (zoom>850 && [...(travel?.journeys.values()??[])].some(j=>j.track)))
  useEffect(()=>{
   if(!moving)return
   const timer=setInterval(()=>{if(!document.hidden)invalidate()},1000/16)
   return ()=>clearInterval(timer)
  },[invalidate,moving])
  const scene = ATMOSPHERES[atmosphere];

  const latest=latestDecisionByIncident(snapshot.decisions.filter(d=>!d.dry_run));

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
    for (const inc of pins) {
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
  }, [clusterOn, pins, zoneFocus]);



  return (
    <>
      <color attach="background" args={[scene.background]} />
      {zoom<45 && atmosphere==='daylight' && <DaySky />}
      <fog attach="fog" args={[scene.fog, 68, 150]} />
      <ambientLight intensity={.57} color={scene.ambient} />
      <hemisphereLight
        args={[scene.ambient, scene.ground, .66]}
      />
      <directionalLight
        position={[-24, 34, -16]}
        intensity={atmosphere==='daylight'?1.95:1.55}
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
      {trafficVisible && <AmbientTraffic/>}

      {/* entities */}
      {layers.resources && snapshot.resources.filter((r) => located(r)&&resourceTypes[r.type]).map((r) => (
        <UnitVehicle
          key={r.resource_id}
          res={r}
          journey={travel?.journeys.get(r.resource_id)}
          dimmed={
            (searchKey ? isSearchDim(r.zone, r.resource_id, RESOURCE_TYPE_LABEL[r.type]) : false) ||
            (zoneFocus != null && r.zone !== zoneFocus)
          }
          reducedMotion={reducedMotion}
        />
      ))}

      {/* incidents: clustered at low zoom, pins otherwise */}
      {layers.incidents && (clusterOn && clusters
        ? pins
            .filter((inc) => !zoneFocus || inc.zone === zoneFocus)
            .filter((inc) => {
              const p = entityPos(inc.lat, inc.lon, inc.zone, inc.incident_id);
              return !clusters.some(
                (c) => Math.floor(p.x / 4) === Math.floor(c.x / 4) && Math.floor(p.z / 4) === Math.floor(c.z / 4),
              );
            })
            .map((inc) => (
              <IncidentPin key={inc.incident_id} inc={inc} decision={latest.get(inc.incident_id)} reducedMotion={reducedMotion} dimmed={isSearchDim(inc.zone,inc.incident_id,inc.incident_type)} />
            ))
        : pins
            .filter((inc) => !zoneFocus || inc.zone === zoneFocus)
            .map((inc) => (
              <IncidentPin key={inc.incident_id} inc={inc} decision={latest.get(inc.incident_id)} reducedMotion={reducedMotion} dimmed={isSearchDim(inc.zone,inc.incident_id,inc.incident_type)} />
            )))}
      {layers.incidents && clusterOn && clusters?.map((c) => <ClusterMarker key={`cl${c.x}:${c.z}`} x={c.x} z={c.z} count={c.n} theme={themeName} />)}

    </>
  );
}
