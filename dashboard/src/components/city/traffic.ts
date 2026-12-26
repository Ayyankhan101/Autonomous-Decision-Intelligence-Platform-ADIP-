/** Background traffic. It is illustrative: it is not data and is switched off until a person turns it on. */
import * as THREE from 'three';
import { streets } from '../../data/streets';
import { finalize, pointAlong, type Finalized } from '../ops/opsRouter';
import { C } from './gfx';
import type { VehicleKit } from './vehicles';
import { rnd, streetWidth } from './world';

interface Way {
  forward: Finalized;
  back: Finalized;
  width: number;
  oneway: boolean;
}
interface Car {
  route: Finalized;
  /** Kilometres along the route. */
  d: number;
  /** Kilometres per second. */
  v: number;
  /** Metres to the left of the road line. */
  off: number;
}

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const Y = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const P = new THREE.Vector3();

export class Traffic {
  readonly group = new THREE.Group();
  private fleets: { mesh: THREE.InstancedMesh; list: Car[] }[] = [];

  constructor(kit: VehicleKit) {
    const ways: Way[] = [];
    for (const s of streets) {
      if (s.cls === 'local') continue;
      const path = s.pts.map(([x, z]) => ({ x, z }));
      const forward = finalize(path);
      const back = finalize(path.slice().reverse());
      if (!forward || !back || forward.total <= 0.12 || Math.abs(path[0].x) >= 6.5 || Math.abs(path[0].z) >= 4.2) continue;
      ways.push({ forward, back, width: streetWidth(s), oneway: !!s.oneway });
    }
    const total = ways.reduce((sum, w) => sum + w.forward.total, 0);
    const make = (kind: string, n: number, colours: string[], vmin: number, vmax: number) => {
      const mesh = new THREE.InstancedMesh(kit.geometry(kind), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.1 }), n);
      const list: Car[] = [];
      for (let i = 0; i < n; i++) {
        let k = rnd(i * 3.3 + kind.length) * total;
        let way = ways[0];
        for (const q of ways) {
          k -= q.forward.total;
          if (k <= 0) {
            way = q;
            break;
          }
        }
        const outer = rnd(i + 0.21) > 0.5;
        list.push({
          route: rnd(i + 0.33) > 0.5 && !way.oneway ? way.back : way.forward,
          d: rnd(i + 0.77) * way.forward.total,
          v: (vmin + rnd(i + 0.11) * (vmax - vmin)) / 1000,
          off: way.oneway ? (way.width / 4) * (outer ? 1 : -1) : way.width >= 16 ? 2.7 + (outer ? 3.4 : 0) : way.width / 4,
        });
        mesh.setColorAt(i, C(colours[Math.floor(rnd(i + 0.5) * colours.length)]));
      }
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.fleets.push({ mesh, list });
    };
    // Pakistan drives on the left.
    if (ways.length) {
      make('car', 520, ['#f1f1ee', '#f1f1ee', '#c3c7ca', '#8b9095', '#2b2f33', '#8d2f2a', '#2f4a6b', '#d9d3c3'], 7, 13);
      make('rickshaw', 170, ['#4e7d3a', '#d2a92f', '#3f7291'], 5, 8);
      make('bus', 46, ['#c8553d', '#3b6f8f', '#dfe3e2', '#4f8a5b'], 6, 10);
    }
  }

  /** Moves every vehicle by `seconds` along its road. Zero places them without moving them. */
  step(seconds: number) {
    for (const { mesh, list } of this.fleets) {
      list.forEach((car, n) => {
        car.d += car.v * seconds;
        if (car.d > car.route.total) car.d = 0;
        const p = pointAlong(car.route, car.d);
        P.set(p.x * 1000 + Math.cos(p.heading) * car.off, 0, p.z * 1000 - Math.sin(p.heading) * car.off);
        mesh.setMatrixAt(n, M.compose(P, Q.setFromAxisAngle(Y, p.heading), ONE));
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
