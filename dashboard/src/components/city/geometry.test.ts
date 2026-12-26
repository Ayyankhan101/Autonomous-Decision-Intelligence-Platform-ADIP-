import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Buildings } from './buildings';
import { Effects, housePlace } from './effects';
import { nearestStreet } from './roads';
import { projectLL } from '../ops/opsData';
import { ribbon } from './gfx';
import { landmarkGeometry } from './landmarkShapes';
import type { PinModel } from './model';
import { Traffic } from './traffic';
import { VehicleKit, vehicleGeometry } from './vehicles';
import { planWorld } from './world';

// These run three.js without a screen: they catch geometry that cannot be built, which the browser would only show as a blank city.

const size = (g: THREE.BufferGeometry) => {
  g.computeBoundingBox();
  return g.boundingBox!.getSize(new THREE.Vector3());
};
const pin = (over: Partial<PinModel>): PinModel => ({
  id: 'inc-1', type: 'fire', zone: 'central', x: 0, z: 0, open: true, priority: null, letter: '', color: '#fff', label: '', selected: false, dimmed: false, ...over,
});

describe('vehicles have a real outline', () => {
  const kinds = ['car', 'ambulance', 'fire_truck', 'police_unit', 'flood_response_unit', 'traffic_management_unit', 'bus', 'rickshaw'];
  it.each(kinds)('%s builds with position, normal and colour', (kind) => {
    const g = vehicleGeometry(kind);
    expect(g).toBeTruthy();
    for (const name of ['position', 'normal', 'color']) expect(g.getAttribute(name)?.count).toBeGreaterThan(100);
    expect(Number.isFinite(size(g).x)).toBe(true);
  });

  it('has sensible sizes in metres', () => {
    const car = size(vehicleGeometry('car'));
    expect(car.z).toBeGreaterThan(3.8);
    expect(car.z).toBeLessThan(4.8);
    expect(car.y).toBeLessThan(2);
    expect(size(vehicleGeometry('fire_truck')).z).toBeGreaterThan(7);
    expect(size(vehicleGeometry('bus')).z).toBeGreaterThan(8.5);
  });

  it('is built once per kind', () => {
    const kit = new VehicleKit();
    expect(kit.geometry('car')).toBe(kit.geometry('car'));
    kit.dispose();
  });
});

describe('landmarks', () => {
  it.each(['fort', 'mosque', 'tower'] as const)('%s builds', (kind) => {
    const g = landmarkGeometry(kind);
    expect(g.getAttribute('position').count).toBeGreaterThan(100);
    expect(g.getAttribute('color')).toBeTruthy();
  });
});

describe('ribbon', () => {
  it('makes two triangles per segment', () => {
    const g = ribbon([[[0, 0], [10, 0], [20, 5]]], 4);
    expect(g.index!.count).toBe(12);
    expect(g.getAttribute('position').count).toBe(6);
  });
});

describe('effects of an incident', () => {
  it('draws a ring for each, and the picture of its type only while it is open', () => {
    const effects = new Effects(new VehicleKit());
    const pins = [pin({ id: 'a', type: 'fire' }), pin({ id: 'b', type: 'accident' }), pin({ id: 'c', type: 'flood' }), pin({ id: 'd', type: 'traffic_spike' }), pin({ id: 'e', type: 'fire', open: false })];
    expect(effects.sync(pins)).toBe(true);
    expect(effects.group.children).toHaveLength(5);
    const counts = effects.group.children.map((g) => g.children.length);
    expect(counts[4]).toBe(1); // closed: ring only
    for (const n of counts.slice(0, 4)) expect(n).toBeGreaterThan(1);
    expect(effects.fires).toHaveLength(1); // only the open fire burns
    expect(effects.animated).toBe(true);
    expect(() => effects.animate(null)).not.toThrow();
    expect(() => effects.animate(12.5)).not.toThrow();
    effects.dispose();
  });

  it('puts the burning house at the place of the incident, and never on a street', () => {
    // The place of the first story of the Presenter is off the street.
    const [sx, sz] = projectLL(34.0325, 71.5679);
    expect(housePlace(sx * 1000, sz * 1000)).toEqual([0, 0]);
    // A place in the middle of a street: the house stands beside it.
    const street = nearestStreet(sx * 1000, sz * 1000, 60)!;
    const [hx, hz] = housePlace(street.x, street.z);
    expect(Math.hypot(hx, hz)).toBeCloseTo(street.width / 2 + 9, 1);
  });

  it('gives every fire its own smoke', () => {
    const effects = new Effects(new VehicleKit());
    effects.sync([pin({ id: 'a', x: 0 }), pin({ id: 'b', x: 1 })]);
    const smokes: THREE.Object3D[] = [];
    effects.group.traverse((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh) smokes.push(o);
    });
    expect(smokes).toHaveLength(2);
    expect(() => effects.animate(4)).not.toThrow();
    effects.dispose();
  });

  it('does not rebuild when nothing changed', () => {
    const effects = new Effects(new VehicleKit());
    expect(effects.sync([pin({})])).toBe(true);
    expect(effects.sync([pin({})])).toBe(false);
    expect(effects.sync([pin({ x: 1 })])).toBe(true);
    expect(effects.sync([])).toBe(true);
    expect(effects.group.children).toHaveLength(0);
    expect(effects.animated).toBe(false);
  });
});

describe('background traffic', () => {
  it('places its vehicles, and moves them only when asked', () => {
    const traffic = new Traffic(new VehicleKit());
    expect(traffic.group.children.length).toBe(3);
    const mesh = traffic.group.children[0] as THREE.InstancedMesh;
    expect(mesh.count).toBe(520);
    traffic.step(0);
    const first = new THREE.Matrix4();
    mesh.getMatrixAt(0, first);
    const placed = first.elements.slice();
    traffic.step(0);
    mesh.getMatrixAt(0, first);
    expect(first.elements).toEqual(placed);
    traffic.step(5);
    mesh.getMatrixAt(0, first);
    expect(first.elements).not.toEqual(placed);
  });
});

describe('houses at an incident', () => {
  it('hides the illustrative houses and trees on its open ground, and brings them back', () => {
    const plan = planWorld([]);
    const scene = new THREE.Scene();
    const buildings = new Buildings(scene, plan);
    const flat = new THREE.Matrix4();
    const hidden = () => {
      let n = 0;
      scene.traverse((o) => {
        const m = o as THREE.InstancedMesh;
        if (!m.isInstancedMesh) return;
        for (let i = 0; i < m.count; i++) {
          m.getMatrixAt(i, flat);
          if (Math.abs(flat.determinant()) < 1e-12) n++;
        }
      });
      return n;
    };
    expect(hidden()).toBe(0);
    const lot = [...plan.tiles.values()].flat()[10];
    expect(buildings.setClear([{ x: lot.x / 1000, z: lot.z / 1000 }])).toBe(true);
    expect(hidden()).toBeGreaterThan(0);
    expect(buildings.setClear([{ x: lot.x / 1000, z: lot.z / 1000 }])).toBe(false); // same ground: nothing to do
    expect(buildings.setClear([])).toBe(true);
    expect(hidden()).toBe(0);
  }, 60000);
});
