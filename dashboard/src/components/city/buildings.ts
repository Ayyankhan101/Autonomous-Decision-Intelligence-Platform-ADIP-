/**
 * Houses, trees, fields and landmarks. The mapped footprints are OpenStreetMap data. The infill houses,
 * their heights, the trees and the fields are illustrative. Built once from the plan; incidents only
 * hide the illustrative houses and trees that stand on their open ground.
 */
import * as THREE from 'three';
import type { Pt } from '../ops/opsRouter';
import { facadeMaterial } from './facade';
import { C, cyl, merge, paint } from './gfx';
import { LANDMARKS } from './landmarks';
import { landmarkGeometry } from './landmarkShapes';
import { flat } from './terrain';
import { TREE_TILE, LOT_TILE, clearedLots, clearedTrees, rnd, type Lot, type WorldPlan } from './world';

const WALLS = ['#d8cbb2', '#cdbf9f', '#e2dccd', '#c4a98a', '#b98e6e', '#cfc8ba', '#dcd0bd', '#c9b99a', '#b9b3a6', '#d4bfa2', '#c08b69', '#d9d8cf'].map(C);
const TREE_COLOURS = ['#5d7a42', '#6d8748', '#4f6d3e', '#7b8f52'];
const FIELD_COLOURS = ['#8d9a63', '#9aa46d', '#a99f74', '#7f9059', '#b0a67f'];
const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const Y = new THREE.Vector3(0, 1, 0);
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const NONE = V(0, 0, 0);

/** A tile of instanced houses with the roof boxes and water tanks that sit on some of them. */
interface HouseTile {
  lots: Lot[];
  hidden: boolean[];
  body: THREE.InstancedMesh;
  roofs: { mesh: THREE.InstancedMesh; of: number[] };
  tanks: { mesh: THREE.InstancedMesh; of: number[] };
}
interface TreeTile {
  list: [number, number][];
  hidden: boolean[];
  mesh: THREE.InstancedMesh;
}

export class Buildings {
  readonly trees = new THREE.Group();
  /** Small detail that is only drawn near the camera. */
  private near: { m: THREE.Object3D; x: number; z: number; max: number }[] = [];
  private houses: HouseTile[] = [];
  private treeTiles: TreeTile[] = [];
  private clearKey = '';

  constructor(scene: THREE.Scene, plan: WorldPlan) {
    this.mapped(scene, plan);
    this.infill(scene, plan);
    this.fields(scene, plan);
    this.makeTrees(plan);
    scene.add(this.trees);
    for (const l of LANDMARKS) {
      const m = new THREE.Mesh(landmarkGeometry(l.kind), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
      m.position.set(l.pos.x * 1000, 0, l.pos.z * 1000);
      m.castShadow = m.receiveShadow = true;
      scene.add(m);
    }
  }

  private mapped(scene: THREE.Scene, plan: WorldPlan) {
    const pos: number[] = [];
    const col: number[] = [];
    const nor: number[] = [];
    const vertex = (x: number, y: number, z: number, n: number[], k: THREE.Color) => {
      pos.push(x, y, z);
      nor.push(...n);
      col.push(k.r, k.g, k.b);
    };
    for (const { path, height, id } of plan.real) {
      const pts = path.map(([x, z]) => [x * 1000, z * 1000]);
      const h = Math.max(5, Math.min(38, (height * 1000) / 1.6));
      const c = WALLS[id % WALLS.length];
      const roof = c.clone().lerp(C('#e6e0d2'), 0.45);
      const shape = pts.map(([x, z]) => new THREE.Vector2(x, z));
      for (const [a, b, d] of THREE.ShapeUtils.triangulateShape(shape, [])) for (const q of [a, d, b]) vertex(pts[q][0], h, pts[q][1], [0, 1, 0], roof);
      const sign = THREE.ShapeUtils.area(shape) > 0 ? 1 : -1;
      pts.forEach(([x, z], i) => {
        const [a, b] = pts[(i + 1) % pts.length];
        const l = Math.hypot(a - x, b - z) || 1;
        const n = [((b - z) / l) * sign, 0, (-(a - x) / l) * sign];
        for (const [px, py, pz] of [[x, 0, z], [a, 0, b], [x, h, z], [x, h, z], [a, 0, b], [a, h, b]]) vertex(px, py, pz, n, c);
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const material = facadeMaterial();
    material.side = THREE.DoubleSide;
    const mesh = new THREE.Mesh(g, material);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  }

  private infill(scene: THREE.Scene, plan: WorldPlan) {
    const unit = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    unit.setAttribute('color', new THREE.BufferAttribute(new Float32Array(unit.attributes.position.count * 3).fill(1), 3));
    const facade = facadeMaterial();
    const plain = new THREE.MeshStandardMaterial({ roughness: 0.9 });
    const tankGeometry = new THREE.CylinderGeometry(0.75, 0.75, 1.6, 9).translate(0, 0.8, 0);
    for (const [key, lots] of plan.tiles) {
      const [tx, tz] = key.split(':').map((v) => (+v + 0.5) * LOT_TILE);
      const roofOf = lots.map((l, i) => (l.s % 5 < 3 ? i : -1)).filter((i) => i >= 0);
      const tankOf = lots.map((l, i) => (l.s % 5 === 1 || l.s % 7 === 2 ? i : -1)).filter((i) => i >= 0);
      const body = new THREE.InstancedMesh(unit, facade, lots.length);
      const roofs = new THREE.InstancedMesh(unit, plain, roofOf.length);
      const tanks = new THREE.InstancedMesh(tankGeometry, plain, tankOf.length);
      lots.forEach((l, i) => body.setColorAt(i, WALLS[Math.floor(rnd(l.s + 0.5) * WALLS.length)].clone().multiplyScalar(0.9 + rnd(l.s) * 0.16)));
      roofOf.forEach((i, n) => roofs.setColorAt(n, C('#cbc2b0').multiplyScalar(0.85 + rnd(lots[i].s) * 0.2)));
      tankOf.forEach((i, n) => tanks.setColorAt(n, C(['#3c6f94', '#2f3438', '#d8d8d2'][lots[i].s % 3])));
      const tile: HouseTile = { lots, hidden: lots.map(() => false), body, roofs: { mesh: roofs, of: roofOf }, tanks: { mesh: tanks, of: tankOf } };
      this.writeHouses(tile);
      body.castShadow = body.receiveShadow = true;
      body.computeBoundingSphere();
      scene.add(body);
      for (const [q, max] of [[roofs, 1500], [tanks, 900]] as const) {
        q.castShadow = true;
        q.computeBoundingSphere();
        scene.add(q);
        this.near.push({ m: q, x: tx, z: tz, max });
      }
      this.houses.push(tile);
    }
  }

  private writeHouses(t: HouseTile) {
    t.lots.forEach((l, i) => t.body.setMatrixAt(i, M.compose(V(l.x, 0, l.z), Q.setFromAxisAngle(Y, l.r), t.hidden[i] ? NONE : V(l.w, l.h, l.d))));
    t.roofs.of.forEach((i, n) => {
      const l = t.lots[i];
      Q.setFromAxisAngle(Y, l.r);
      const o = V(l.w * 0.26, l.h, l.d * 0.22 * (l.s % 2 ? 1 : -1)).applyQuaternion(Q);
      t.roofs.mesh.setMatrixAt(n, M.compose(V(l.x + o.x, l.h, l.z + o.z), Q, t.hidden[i] ? NONE : V(l.w * 0.3, 2.3, l.d * 0.32)));
    });
    t.tanks.of.forEach((i, n) => {
      const l = t.lots[i];
      Q.setFromAxisAngle(Y, l.r);
      const o = V(-l.w * 0.28, 0, l.d * 0.25).applyQuaternion(Q);
      t.tanks.mesh.setMatrixAt(n, M.compose(V(l.x + o.x, l.h, l.z + o.z), Q, t.hidden[i] ? NONE : V(1, 1, 1)));
    });
    for (const m of [t.body, t.roofs.mesh, t.tanks.mesh]) m.instanceMatrix.needsUpdate = true;
  }

  private fields(scene: THREE.Scene, plan: WorldPlan) {
    if (!plan.fields.length) return;
    const patches = plan.fields.map((f) =>
      paint(new THREE.PlaneGeometry(f.w - 3, f.d - 3).rotateX(-Math.PI / 2).rotateY(-f.a).translate(f.x, 0, f.z), FIELD_COLOURS[f.colour]),
    );
    flat(scene, merge(patches), { vertexColors: true }, -49);
    patches.forEach((g) => g.dispose());
  }

  private makeTrees(plan: WorldPlan) {
    const blob = new THREE.IcosahedronGeometry(1, 1);
    const p = blob.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const k = 0.86 + rnd(Math.round(p.getX(i) * 50) + Math.round(p.getY(i) * 70) * 3 + Math.round(p.getZ(i) * 90) * 7) * 0.28;
      p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.92 + 1.75, p.getZ(i) * k);
    }
    blob.computeVertexNormals();
    const geometry = merge([paint(blob, '#ffffff'), cyl(0.12, 1.2, 0, 0.6, 0, '#7a6047', 0.09, 5)]);
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
    for (const [key, list] of plan.trees) {
      const [tx, tz] = key.split(':').map((v) => (+v + 0.5) * TREE_TILE);
      const mesh = new THREE.InstancedMesh(geometry, material, list.length);
      list.forEach(([x, z], i) => mesh.setColorAt(i, C(TREE_COLOURS[Math.floor(rnd(x * 3 + z) * 4)])));
      const tile: TreeTile = { list, hidden: list.map(() => false), mesh };
      this.writeTrees(tile);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      this.trees.add(mesh);
      this.near.push({ m: mesh, x: tx, z: tz, max: 2600 });
      this.treeTiles.push(tile);
    }
  }

  private writeTrees(t: TreeTile) {
    t.list.forEach(([x, z], i) => {
      const r = 1.7 + rnd(x + z) * 1.9;
      t.mesh.setMatrixAt(i, M.compose(V(x, 0, z), Q.setFromAxisAngle(Y, rnd(x) * 6), t.hidden[i] ? NONE : V(r, r * (0.95 + rnd(z) * 0.4), r)));
    });
    t.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Hides the illustrative houses and trees on the open ground of the incidents. `clears` are in kilometres. */
  setClear(clears: readonly Pt[]) {
    const key = clears.map((c) => c.x.toFixed(3) + ',' + c.z.toFixed(3)).join('|');
    if (key === this.clearKey) return false;
    this.clearKey = key;
    for (const t of this.houses) {
      const next = clearedLots(t.lots, clears);
      if (next.some((v, i) => v !== t.hidden[i])) {
        t.hidden = next;
        this.writeHouses(t);
      }
    }
    for (const t of this.treeTiles) {
      const next = clearedTrees(t.list, clears);
      if (next.some((v, i) => v !== t.hidden[i])) {
        t.hidden = next;
        this.writeTrees(t);
      }
    }
    return true;
  }

  /** Draws small detail only near the camera. */
  cull(camera: THREE.Vector3) {
    for (const n of this.near) n.m.visible = Math.hypot(n.x - camera.x, camera.y, n.z - camera.z) < n.max + 350;
  }
}
