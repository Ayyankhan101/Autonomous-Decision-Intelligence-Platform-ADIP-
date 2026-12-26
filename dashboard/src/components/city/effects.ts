/**
 * What an open incident looks like on the ground: a ring, and by type a burning house, a crashed car pile,
 * a flooded street or a jam. The pictures are illustrative. Where and whether they stand comes from the snapshot.
 */
import * as THREE from 'three';
import { disposeTree, PAINT } from './gfx';
import type { PinModel } from './model';
import { nearestStreet } from './roads';
import type { VehicleKit } from './vehicles';
import { rnd } from './world';

const std = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: 0.8 });

/** From the middle of the burning house to the kerb, in metres. The house is 12 by 10 m. */
const HOUSE_ROOM = 9;
/** Where the burning house stands, from the place of the incident: right there, or beside the street that is there. */
export function housePlace(x: number, z: number): [number, number] {
  const street = nearestStreet(x, z, 24);
  const room = street ? street.width / 2 + HOUSE_ROOM : 0;
  if (!street || street.gap >= room) return [0, 0];
  const away = street.gap > 0.5 ? Math.atan2(x - street.x, z - street.z) : street.heading + Math.PI / 2;
  return [street.x + Math.sin(away) * room - x, street.z + Math.cos(away) * room - z];
}

export class Effects {
  readonly group = new THREE.Group();
  private key = '';
  private flames: THREE.Mesh[] = [];
  private smokes: THREE.InstancedMesh[] = [];
  /** Places of the burning houses, in metres. */
  readonly fires: THREE.Vector3[] = [];

  private readonly kit: VehicleKit;

  constructor(kit: VehicleKit) {
    this.kit = kit;
  }

  /** Something here moves while the simulation runs. */
  get animated() {
    return this.flames.length > 0 || this.smokes.length > 0;
  }

  /** Rebuilds only when an incident, its type or its state changes. Returns true when it did. */
  sync(pins: readonly PinModel[]) {
    const key = pins.map((p) => `${p.id}:${p.type}:${p.open}:${p.x.toFixed(4)},${p.z.toFixed(4)}`).join('|');
    if (key === this.key) return false;
    this.key = key;
    disposeTree(this.group);
    this.group.clear();
    this.flames = [];
    this.smokes = [];
    this.fires.length = 0;
    for (const pin of pins) this.add(pin);
    return true;
  }

  private add(pin: PinModel) {
    const G = new THREE.Group();
    G.position.set(pin.x * 1000, 0, pin.z * 1000);
    this.group.add(G);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(13, 15.5, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: pin.open ? '#d9483b' : '#4a9b63', opacity: 0.85, depthTest: false, depthWrite: false, ...PAINT }),
    );
    ring.renderOrder = -38;
    G.add(ring);
    if (!pin.open) return;
    if (pin.type === 'fire') {
      const [hx, hz] = housePlace(pin.x * 1000, pin.z * 1000);
      this.fires.push(new THREE.Vector3(pin.x * 1000 + hx, 0, pin.z * 1000 + hz));
      const house = new THREE.Mesh(new THREE.BoxGeometry(12, 7.2, 10).translate(0, 3.6, 0), std('#8d7560'));
      house.position.set(hx, 0, hz);
      house.castShadow = true;
      const soot = new THREE.Mesh(new THREE.BoxGeometry(12.2, 2.6, 10.2).translate(0, 5.8, 0), std('#3b332c'));
      soot.position.copy(house.position);
      G.add(house, soot);
      const flame = new THREE.MeshBasicMaterial({ color: '#e8792b' });
      const core = new THREE.MeshBasicMaterial({ color: '#f7c46a' });
      for (let k = 0; k < 7; k++) {
        const f = new THREE.Mesh(new THREE.ConeGeometry(0.9 + rnd(k) * 0.6, 2.8 + rnd(k + 0.5) * 2, 7).translate(0, 1.2, 0), k % 3 ? flame : core);
        f.position.set(hx - 4.4 + k * 1.45, 6.4 + rnd(k + 0.3), hz + (rnd(k + 0.2) - 0.5) * 6);
        f.userData.flame = k;
        G.add(f);
        this.flames.push(f);
      }
      const smoke = new THREE.InstancedMesh(
        new THREE.IcosahedronGeometry(1, 2),
        new THREE.MeshStandardMaterial({ color: '#5a5752', transparent: true, opacity: 0.34, roughness: 1, depthWrite: false }),
        34,
      );
      smoke.position.copy(house.position);
      smoke.frustumCulled = false;
      G.add(smoke);
      this.smokes.push(smoke);
    } else if (pin.type === 'accident') {
      const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 });
      ([[-2.6, 0.5, 0.9, '#c9cdd0'], [1.9, -1.2, 2.5, '#9a3a32'], [5.8, 3.2, -0.6, '#e9e7df']] as const).forEach(([x, z, r, c]) => {
        const m = new THREE.Mesh(this.kit.geometry('car'), material.clone());
        (m.material as THREE.MeshStandardMaterial).color.set(c);
        m.position.set(x, 0, z);
        m.rotation.y = r;
        m.castShadow = true;
        G.add(m);
      });
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * 6.28;
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.75, 10).translate(0, 0.37, 0), std('#dc6a2c'));
        cone.position.set(Math.cos(a) * 9, 0, Math.sin(a) * 9);
        cone.castShadow = true;
        G.add(cone);
      }
    } else if (pin.type === 'flood') {
      const water = new THREE.Mesh(
        new THREE.CircleGeometry(34, 48).rotateX(-Math.PI / 2),
        new THREE.MeshStandardMaterial({ color: '#6d8794', transparent: true, opacity: 0.86, roughness: 0.12, metalness: 0.25, depthWrite: false }),
      );
      water.position.y = 0.25;
      water.receiveShadow = true;
      G.add(water);
    } else {
      for (let k = 0; k < 9; k++) {
        const m = new THREE.Mesh(
          this.kit.geometry(k === 4 ? 'bus' : 'car'),
          new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, color: ['#eceae4', '#9ea4a8', '#3c5877', '#a2453b'][k % 4] }),
        );
        m.position.set(((k % 2) - 0.5) * 4.6, 0, -18 + k * 6);
        m.castShadow = true;
        G.add(m);
      }
    }
  }

  /** Flames flicker and smoke rises. `seconds` is null for a still picture (reduced motion, or the simulation is stopped). */
  animate(seconds: number | null) {
    for (const f of this.flames) f.scale.set(1, seconds === null ? 1 : 0.8 + 0.35 * Math.sin(seconds * 9 + f.userData.flame * 1.9), 1);
    const M = new THREE.Matrix4();
    for (const smoke of this.smokes) {
      for (let k = 0; k < 34; k++) {
        const t = ((seconds === null ? 3 : seconds) * 0.11 + k / 34) % 1;
        const r = 1.4 + t * 9;
        M.makeScale(r, r * 0.8, r).setPosition(t * 24 + Math.sin(k * 2.1) * 2.5 * (1 + t), 8 + t * 52, Math.cos(k * 1.7) * 2.5 * (1 + t));
        smoke.setMatrixAt(k, M);
      }
      smoke.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    disposeTree(this.group);
    this.group.clear();
  }
}
