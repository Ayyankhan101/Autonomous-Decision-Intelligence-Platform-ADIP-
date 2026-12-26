/** Vehicles with a real outline: ambulance, fire truck, police car, flood unit, traffic unit, car, bus, rickshaw. */
import * as THREE from 'three';
import { box, merge, paint, profile } from './gfx';

const GLASS = '#1d2b38';

const wheels = (zs: number[], half: number, r: number) =>
  zs.flatMap((z) =>
    [-1, 1].flatMap((s) => [
      paint(new THREE.CylinderGeometry(r, r, 0.26, 14).rotateZ(Math.PI / 2).translate(s * half, r, z), '#17191c'),
      paint(new THREE.CylinderGeometry(r * 0.52, r * 0.52, 0.28, 10).rotateZ(Math.PI / 2).translate(s * half, r, z), '#9aa0a6'),
    ]),
  );

export function vehicleGeometry(kind: string): THREE.BufferGeometry {
  const p: THREE.BufferGeometry[] = [];
  if (kind === 'ambulance') {
    p.push(profile([[-2.65, 0.45], [-2.65, 2.25], [-2.5, 2.4], [1.0, 2.4], [1.35, 2.25], [2.05, 1.35], [2.6, 1.15], [2.7, 0.95], [2.7, 0.45]], 1.95, '#f6f6f3'));
    p.push(profile([[1.18, 1.42], [1.12, 2.12], [1.36, 2.12], [1.92, 1.42]], 2.0, GLASS, 0.02), profile([[0.15, 1.42], [0.15, 2.08], [1.02, 2.08], [1.06, 1.42]], 2.0, GLASS, 0.02));
    p.push(box(1.62, 0.78, 0.05, 0, 1.78, 1.72, GLASS));
    p.push(box(2.01, 0.26, 5.1, 0, 1.12, -0.05, '#c23a34'), box(0.62, 0.17, 0.06, 0, 1.9, -2.72, '#c23a34'), box(0.17, 0.62, 0.06, 0, 1.9, -2.73, '#c23a34'));
    for (const s of [-1, 1]) p.push(box(0.05, 0.17, 0.62, s * 1.0, 1.85, -1.3, '#c23a34'), box(0.05, 0.62, 0.17, s * 1.0, 1.85, -1.3, '#c23a34'));
    p.push(...wheels([1.75, -1.65], 0.86, 0.38));
  } else if (kind === 'fire_truck') {
    p.push(profile([[2.0, 0.6], [2.0, 2.75], [2.2, 2.9], [3.75, 2.9], [4.0, 2.6], [4.15, 1.6], [4.15, 0.6]], 2.4, '#b8342b'));
    p.push(profile([[-4.1, 0.75], [-4.1, 2.75], [1.85, 2.75], [1.85, 0.75]], 2.4, '#b8342b', 0.06));
    p.push(box(2.05, 0.85, 0.06, 0, 2.1, 4.12, GLASS), profile([[2.35, 1.75], [2.35, 2.5], [3.65, 2.5], [3.8, 1.75]], 2.46, GLASS, 0.02));
    for (let k = 0; k < 4; k++) for (const s of [-1, 1]) p.push(box(0.05, 1.25, 1.2, s * 1.21, 1.75, -3.35 + k * 1.38, '#b9bec3'));
    p.push(box(2.46, 0.2, 8.0, 0, 1.0, -0.05, '#efe9dc'), box(2.1, 0.5, 0.2, 0, 0.8, 4.2, '#d8d8d4'));
    for (const s of [-1, 1]) p.push(box(0.1, 0.16, 6.2, s * 0.42, 3.1, -1.1, '#c9ced2'));
    for (let k = 0; k < 13; k++) p.push(box(0.8, 0.07, 0.08, 0, 3.1, -4 + k * 0.48, '#c9ced2'));
    p.push(...wheels([3.0, -1.9, -3.05], 1.05, 0.52));
  } else if (kind === 'flood_response_unit') {
    p.push(profile([[-2.7, 0.65], [-2.7, 1.35], [0.0, 1.35], [0.1, 2.05], [1.2, 2.05], [1.75, 1.4], [2.7, 1.25], [2.75, 0.65]], 1.95, '#e08a2e'));
    p.push(profile([[0.25, 1.42], [0.28, 1.93], [1.1, 1.93], [1.5, 1.42]], 2.0, GLASS, 0.02), box(1.6, 0.5, 0.05, 0, 1.72, 1.5, GLASS));
    p.push(profile([[-3.2, 1.75], [-2.9, 1.5], [-0.2, 1.5], [0.25, 1.95], [-3.2, 2.0]], 1.5, '#2f7fa8', 0.12), ...wheels([1.75, -1.7], 0.88, 0.44));
  } else if (kind === 'bus') {
    p.push(profile([[-4.6, 0.5], [-4.6, 2.9], [-4.4, 3.05], [4.3, 3.05], [4.6, 2.8], [4.7, 0.5]], 2.4, '#ffffff'), profile([[-4.1, 1.7], [-4.1, 2.55], [4.0, 2.55], [4.0, 1.7]], 2.46, GLASS, 0.02));
    p.push(box(2.05, 1.05, 0.05, 0, 2.1, 4.72, GLASS), box(2.46, 0.22, 9, 0, 1.25, 0, '#d0a13c'), ...wheels([3.1, -2.8], 1.03, 0.5));
  } else if (kind === 'rickshaw') {
    p.push(profile([[-1.25, 0.35], [-1.3, 1.1], [0.2, 1.0], [0.75, 1.1], [1.15, 0.75], [1.2, 0.35]], 1.25, '#ffffff'), profile([[-1.3, 1.55], [-1.2, 1.78], [0.55, 1.78], [0.85, 1.6], [0.8, 1.52]], 1.3, '#2f3b2f', 0.05));
    p.push(box(1.0, 0.55, 0.04, 0, 1.35, 0.78, GLASS), box(1.2, 0.75, 0.05, 0, 1.3, -1.25, '#2f3b2f'), ...wheels([-0.8], 0.55, 0.24), ...wheels([0.95], 0.06, 0.24));
  } else {
    const police = kind === 'police_unit';
    const traffic = kind === 'traffic_management_unit';
    const body = police ? '#f2f3f1' : traffic ? '#f0f0ea' : '#ffffff';
    p.push(profile([[-2.1, 0.38], [-2.12, 0.95], [-1.75, 1.05], [-1.2, 1.5], [0.45, 1.5], [1.15, 1.0], [2.0, 0.86], [2.1, 0.62], [2.1, 0.38]], 1.72, body));
    p.push(profile([[-1.42, 1.04], [-1.1, 1.42], [0.4, 1.42], [0.92, 1.04]], 1.76, GLASS, 0.02), box(1.42, 0.44, 0.04, 0, 1.24, 0.86, GLASS), box(1.42, 0.4, 0.04, 0, 1.26, -1.52, GLASS));
    if (police) p.push(box(1.77, 0.34, 1.9, 0, 0.74, -0.3, '#23406e'), box(1.5, 0.05, 1.0, 0, 0.98, 1.5, '#23406e'));
    if (traffic) p.push(box(1.77, 0.22, 3.9, 0, 0.72, 0, '#e3b02f'));
    p.push(...wheels([1.3, -1.3], 0.78, 0.32));
  }
  if (kind !== 'bus' && kind !== 'rickshaw') {
    const z = kind === 'fire_truck' ? 4.32 : kind === 'ambulance' ? 2.8 : 2.14;
    p.push(box(0.3, 0.12, 0.05, 0.6, 0.72, z, '#fff6da'), box(0.3, 0.12, 0.05, -0.6, 0.72, z, '#fff6da'));
  }
  return merge(p);
}

/** Height and position along the vehicle of the light bar, per type. */
export const LIGHT_BAR: Record<string, [y: number, z: number]> = {
  ambulance: [2.5, 0.9],
  fire_truck: [3.05, 3.1],
  police_unit: [1.62, -0.35],
  flood_response_unit: [2.16, 0.65],
  traffic_management_unit: [1.62, -0.35],
};

/** One geometry per kind for the whole scene. */
export class VehicleKit {
  private cache = new Map<string, THREE.BufferGeometry>();

  geometry(kind: string) {
    let g = this.cache.get(kind);
    if (!g) this.cache.set(kind, (g = vehicleGeometry(kind)));
    return g;
  }

  /** Metres from the front to the back. */
  length(kind: string) {
    const g = this.geometry(kind);
    if (!g.boundingBox) g.computeBoundingBox();
    return g.boundingBox!.max.z - g.boundingBox!.min.z;
  }

  dispose() {
    for (const g of this.cache.values()) g.dispose();
    this.cache.clear();
  }
}
