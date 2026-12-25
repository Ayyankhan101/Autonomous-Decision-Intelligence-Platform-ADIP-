/** Small three.js helpers for the 3D city. 1 unit = 1 metre. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const C = (hex: string) => new THREE.Color(hex);

/** Paint on the ground: blends, but stays in the opaque pass, so it never covers buildings or vehicles. */
export const PAINT = {
  transparent: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.SrcAlphaFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendEquation: THREE.AddEquation,
} as const;

/** A flat ribbon along polylines of [x, z] points: roads, routes and lane marks. */
export function ribbon(lines: number[][][], width: number | ((i: number) => number), y = 0, offset = 0): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  lines.forEach((pts, li) => {
    const w = (typeof width === 'number' ? width : width(li)) / 2;
    let len = 0;
    pts.forEach(([x, z], i) => {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      let nx = -(b[1] - a[1]);
      let nz = b[0] - a[0];
      const l = Math.hypot(nx, nz) || 1;
      nx /= l;
      nz /= l;
      let m = 1;
      if (i && i < pts.length - 1) {
        const dx = x - a[0];
        const dz = z - a[1];
        const dl = Math.hypot(dx, dz) || 1;
        m = 1 / Math.max(0.5, Math.abs((-dz / dl) * nx + (dx / dl) * nz));
      }
      if (i) len += Math.hypot(x - a[0], z - a[1]);
      const n = pos.length / 3;
      pos.push(x + nx * (offset + w * m), y, z + nz * (offset + w * m), x + nx * (offset - w * m), y, z + nz * (offset - w * m));
      uv.push(0, len, 1, len);
      if (i) idx.push(n - 2, n, n - 1, n, n + 1, n - 1);
    });
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx);
  return g;
}

/** Gives every vertex one colour, so many parts can share one material. */
export function paint(g: THREE.BufferGeometry, hex: string) {
  const c = C(hex);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return g.index ? g.toNonIndexed() : g;
}

export const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: string, ry = 0) =>
  paint(new THREE.BoxGeometry(w, h, d).rotateY(ry).translate(x, y, z), hex);

export const cyl = (r: number, h: number, x: number, y: number, z: number, hex: string, r2 = r, seg = 12) =>
  paint(new THREE.CylinderGeometry(r2, r, h, seg).translate(x, y, z), hex);

export const sphere = (r: number, x: number, y: number, z: number, hex: string, sy = 1) =>
  paint(new THREE.SphereGeometry(r, 20, 12, 0, 7, 0, 1.75).scale(1, sy, 1).translate(x, y, z), hex);

/** Side profile (z forward, y up) pulled out to a width. Gives a real vehicle outline instead of a box. */
export function profile(pts: number[][], width: number, hex: string, bevel = 0.09) {
  const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(s, {
    depth: width - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 2,
    curveSegments: 3,
  });
  return paint(g.translate(0, 0, -(width / 2 - bevel)).rotateY(-Math.PI / 2), hex);
}

/** Merges painted parts into one geometry with position, normal and colour only. */
export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  return mergeGeometries(
    parts.map((q) => {
      q.deleteAttribute('uv');
      return q.index ? q.toNonIndexed() : q;
    }),
  );
}

/** Frees everything below `root` that lives on the GPU: geometries, materials and their textures. */
export function disposeTree(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    mesh.geometry?.dispose();
    const materials = mesh.material ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : [];
    for (const material of materials) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
      material.dispose();
    }
    if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
  });
}
