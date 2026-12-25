/** Illustrative shapes of the three landmarks. Their places are real (`landmarks.ts`). The shapes are not surveyed. */
import * as THREE from 'three';
import { box, cyl, merge, paint, sphere } from './gfx';
import type { Landmark } from './landmarks';

export function landmarkGeometry(kind: Landmark['kind']): THREE.BufferGeometry {
  const p: THREE.BufferGeometry[] = [];
  const dome = (r: number, x: number, y: number, z: number, hex = '#f3efe6') =>
    p.push(sphere(r, x, y, z, hex, 1.18), cyl(0.12, 2.2, x, y + r * 1.18 + 0.8, z, '#c7a14a'));
  if (kind === 'mosque') {
    p.push(box(44, 0.8, 36, 0, 0.4, 0, '#d9d0bf'), box(40, 11, 11, 0, 6, -11, '#efe9dc'), box(41, 1, 12, 0, 11.6, -11, '#e2d9c6'));
    for (let k = -2; k <= 2; k++)
      p.push(
        box(4.6, 7, 0.4, k * 7.4, 4.6, -5.3, '#8f7d63'),
        paint(new THREE.CylinderGeometry(2.3, 2.3, 0.4, 16, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI / 2).translate(k * 7.4, 8.1, -5.3), '#8f7d63'),
      );
    dome(5, 0, 13, -11);
    dome(3.8, -11.5, 12.6, -11);
    dome(3.8, 11.5, 12.6, -11);
    for (const s of [-1, 1]) {
      p.push(cyl(1.9, 26, s * 20.5, 13, -6, '#eee7d8', 1.5, 8), cyl(2.4, 0.7, s * 20.5, 18, -6, '#ddd3bf', 2.4, 8), cyl(2.3, 0.7, s * 20.5, 26, -6, '#ddd3bf', 2.3, 8));
      dome(1.6, s * 20.5, 27.4, -6);
      p.push(box(2, 6, 34, s * 21, 3, 1, '#e6dece'));
    }
    p.push(box(44, 7, 2, 0, 3.5, 17, '#e6dece'), box(9, 11, 3.4, 0, 5.5, 17, '#efe9dc'), box(4, 7, 3.6, 0, 3.5, 17.1, '#7d6b53'), box(9, 0.5, 9, 0, 0.95, 5, '#7fa7ad'));
  } else if (kind === 'fort') {
    const ring: [number, number][] = [[-95, -30], [-60, -62], [10, -66], [75, -44], [98, 6], [70, 52], [0, 62], [-70, 46]];
    p.push(paint(new THREE.CylinderGeometry(92, 118, 14, 28).scale(1, 1, 0.68).translate(0, 7, 0), '#a89a78'));
    ring.forEach(([x, z], n) => {
      const [a, b] = ring[(n + 1) % ring.length];
      const l = Math.hypot(a - x, b - z);
      const r = -Math.atan2(b - z, a - x);
      p.push(
        box(l, 26, 4, ((x + a) / 2) * 0.86, 21, ((z + b) / 2) * 0.86, '#a8694b', r),
        box(l, 1.6, 5, ((x + a) / 2) * 0.86, 34.4, ((z + b) / 2) * 0.86, '#94583d', r),
        cyl(8.5, 32, x * 0.86, 22, z * 0.86, '#a16246', 7.4, 14),
        cyl(7.9, 1.6, x * 0.86, 38.5, z * 0.86, '#8c5239', 7.9, 14),
      );
    });
    p.push(box(54, 14, 22, -12, 33, -6, '#c9b393'), box(30, 18, 18, 34, 35, 6, '#bfa684'), box(56, 1, 24, -12, 40.4, -6, '#d8c8ab'), cyl(0.3, 16, 34, 52, 6, '#dddddd'));
  } else {
    p.push(box(9, 1, 9, 0, 0.5, 0, '#cfc4ae'), box(6.4, 9, 6.4, 0, 5.4, 0, '#e9e1cf'), box(7.2, 0.7, 7.2, 0, 10.2, 0, '#b0563f'), box(5.2, 7, 5.2, 0, 14, 0, '#e9e1cf'));
    p.push(box(6, 0.6, 6, 0, 17.8, 0, '#b0563f'), box(4.2, 6, 4.2, 0, 21, 0, '#e9e1cf'), box(4.8, 0.5, 4.8, 0, 24.2, 0, '#b0563f'));
    for (let k = 0; k < 4; k++)
      p.push(
        paint(new THREE.CylinderGeometry(1.35, 1.35, 0.2, 24).rotateX(Math.PI / 2).translate(0, 21.2, 2.18).rotateY((k * Math.PI) / 2), '#fbfaf5'),
        box(0.14, 1.1, 0.1, 0, 21.6, 2.32, '#222222').rotateY((k * Math.PI) / 2),
        box(2.4, 5, 0.15, 0, 4.5, 3.22, '#8a7558').rotateY((k * Math.PI) / 2),
      );
    dome(2.1, 0, 24.6, 0, '#d9cdb4');
  }
  return merge(p);
}
