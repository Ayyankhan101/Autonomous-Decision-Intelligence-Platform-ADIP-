import { useMemo, useLayoutEffect, useRef } from 'react';
import * as THREE from 'three';
import { useOpsStore } from './opsStore';
import { footprints, plan, type Lot, type Point } from './urbanPlan';

const palette = [
  '#c6b59e',
  '#b2bbc1',
  '#97aebb',
  '#e2d3b8',
  '#b9b6a9',
  '#85a6ae',
].map((c) => new THREE.Color(c));
function batch(lots: Lot[]) {
  const xyz: number[] = [],
    rgb: number[] = [],
    uv: number[] = [];
  function vertex([x, z]: Point, y: number, color: THREE.Color, u = 0, v = 0) {
    xyz.push(x, y, z);
    rgb.push(color.r, color.g, color.b);
    uv.push(u, v);
  }
  for (const { path, id, height } of lots) {
    const color = palette[id % palette.length],
      roof = color.clone().lerp(new THREE.Color('#faf4e8'), 0.18);
    const faces = THREE.ShapeUtils.triangulateShape(
      path.map(([x, z]) => new THREE.Vector2(x, z)),
      [],
    );
    for (const [a, b, c] of faces) {
      vertex(path[a], height, roof);
      vertex(path[c], height, roof);
      vertex(path[b], height, roof);
    }
    // Small roof access structures on rectangular procedural lots.
    if (path.length === 4 && id % 4 === 0 && height > 0.013) {
      const center = path.reduce(
        ([x, z], [px, pz]) => [x + px / 4, z + pz / 4] as Point,
        [0, 0] as Point,
      );
      const inset = path.map(
        ([x, z]) =>
          [
            center[0] + (x - center[0]) * 0.28,
            center[1] + (z - center[1]) * 0.28,
          ] as Point,
      );
      const top = height + 0.0035;
      const cap = roof.clone().multiplyScalar(0.68);
      for (const [a, b, c] of faces) {
        vertex(inset[a], top, cap);
        vertex(inset[c], top, cap);
        vertex(inset[b], top, cap);
      }
      for (let edge = 0; edge < 4; edge++) {
        const a = inset[edge],
          b = inset[(edge + 1) % 4];
        vertex(a, height, cap);
        vertex(b, height, cap);
        vertex(a, top, cap);
        vertex(a, top, cap);
        vertex(b, height, cap);
        vertex(b, top, cap);
      }
    }
    for (let n = 0; n < path.length; n++) {
      const a = path[n],
        b = path[(n + 1) % path.length];
      const u = Math.max(
          1,
          Math.round(Math.hypot(a[0] - b[0], a[1] - b[1]) / 0.004),
        ),
        v = Math.max(1, Math.round(height / 0.005));
      vertex(a, -0.003, color);
      vertex(b, -0.003, color, u);
      vertex(a, height, color, 0, v);
      vertex(a, height, color, 0, v);
      vertex(b, -0.003, color, u);
      vertex(b, height, color, u, v);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}
function facade(lit: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#dedcd2';
  ctx.fillRect(0, 0, 128, 128);
  for (let row = 0; row < 2; row++)
    for (let col = 0; col < 2; col++) {
      const x = col * 64,
        y = row * 64;
      ctx.fillStyle = '#afb3af';
      ctx.fillRect(x, y + 55, 64, 3);
      ctx.fillStyle = '#555f69';
      ctx.fillRect(x + 8, y + 11, 48, 36);
      const pane = ctx.createLinearGradient(x, y + 11, x, y + 46);
      pane.addColorStop(
        0,
        lit && (row + col) % 2 === 0 ? '#ffe3ad' : '#2d455d',
      );
      pane.addColorStop(
        1,
        lit && (row + col) % 2 === 0 ? '#a8592d' : '#8195a0',
      );
      ctx.fillStyle = pane;
      ctx.fillRect(x + 11, y + 14, 42, 29);
      ctx.fillStyle = '#7d8491';
      ctx.fillRect(x + 32, y + 14, 2, 29);
    }
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function Planting({ dusk }: { dusk: boolean }) {
  const trees = useRef<THREE.InstancedMesh>(null),
    posts = useRef<THREE.InstancedMesh>(null),
    heads = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = new THREE.Matrix4();
    plan.trees.forEach(([x, z], i) => {
      const r = 0.004 + (i % 5) * 0.001;
      trees.current!.setMatrixAt(
        i,
        m.makeScale(r, r * 1.7, r).setPosition(x, r, z),
      );
      trees.current!.setColorAt(
        i,
        new THREE.Color(['#427654', '#73945b', '#487660'][i % 3]),
      );
    });
    plan.lights.forEach(([x, z], i) => {
      posts.current!.setMatrixAt(i, m.makeTranslation(x, 0.003, z));
      heads.current!.setMatrixAt(i, m.makeTranslation(x, 0.009, z));
    });
  }, []);
  return (
    <>
      <instancedMesh
        ref={trees}
        args={[undefined, undefined, plan.trees.length]}
        castShadow
      >
        <icosahedronGeometry args={[1, 0]} />
        <meshStandardMaterial flatShading />
      </instancedMesh>
      <instancedMesh
        ref={posts}
        args={[undefined, undefined, plan.lights.length]}
      >
        <cylinderGeometry args={[0.00017, 0.00028, 0.012, 5]} />
        <meshStandardMaterial color="#455464" />
      </instancedMesh>
      <instancedMesh
        ref={heads}
        args={[undefined, undefined, plan.lights.length]}
      >
        <boxGeometry args={[0.002, 0.0005, 0.0007]} />
        <meshStandardMaterial
          color="#f9ecd4"
          emissive="#ffbc65"
          emissiveIntensity={dusk ? 0.85 : 0}
        />
      </instancedMesh>
    </>
  );
}
export function UrbanGeometry({ dusk }: { dusk: boolean }) {
  const quality = useOpsStore((s) => s.quality);
  const detailed = useOpsStore((s) => s.zoom > 240);
  const texture = useMemo(() => facade(dusk), [dusk]);
  const tiles = useMemo(() => {
    const groups = new Map<string, Lot[]>();
    for (const lot of [...footprints, ...plan.lots]) {
      const [x, z] = lot.path[0],
        key = Math.floor(x / 3) + ',' + Math.floor(z / 3);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(lot);
    }
    return [...groups.values()].map((lots) => {
      const city = batch(lots);
      // Flatten the building silhouettes in the sun direction for inexpensive
      // static shadows on the level streetscape, including on integrated GPUs.
      const shadows = city.clone();
      shadows.deleteAttribute('color');
      shadows.deleteAttribute('normal');
      shadows.deleteAttribute('uv');
      const p = shadows.getAttribute('position');
      for (let n = 0; n < p.count; n++) {
        const y = Math.max(0, p.getY(n));
        p.setXYZ(n, p.getX(n) + y * 0.7, 0.0003, p.getZ(n) + y * 0.47);
      }
      return { city, shadows };
    });
  }, []);
  useLayoutEffect(
    () => () => {
      tiles.forEach((t) => {
        t.city.dispose();
        t.shadows.dispose();
      });
    },
    [tiles],
  );
  useLayoutEffect(() => () => texture.dispose(), [texture]);
  return (
    <>
      {tiles.map((tile, i) => (
        <group key={i}>
          {detailed && quality === 'medium' && (
            <mesh geometry={tile.shadows}>
              <meshBasicMaterial
                color="#1e3345"
                side={THREE.DoubleSide}
                transparent
                opacity={0.19}
              />
            </mesh>
          )}
          <mesh geometry={tile.city} castShadow receiveShadow>
            <meshStandardMaterial
              key={String(detailed)}
              map={detailed ? texture : null}
              side={THREE.DoubleSide}
              vertexColors
              roughness={0.72}
              color={dusk ? '#adb6dc' : '#f4f5f8'}
            />
          </mesh>
        </group>
      ))}
      {quality !== 'low' && <Planting dusk={dusk} />}
    </>
  );
}
