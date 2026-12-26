import { describe, expect, it } from 'vitest';
import { ZONE_GEO } from '../../data/peshawarZones';
import { projectLL, zoneCentroidXZ } from '../ops/opsData';
import { MAX_ZOOM, MIN_ZOOM, OLD_CITY, OLD_CITY_ZOOM } from '../ops/opsStore';
import { CITY_CENTRE, FOLLOW_DIRECTION, MAX_DISTANCE, MIN_DISTANCE, VIEW_DIRECTION, cameraGoal, distanceForZoom, fitView, lockDistance, project, zoomedDistance } from './camera';
import * as THREE from 'three';

describe('distanceForZoom: the store zoom (larger is closer) as a distance in metres', () => {
  it('hits the values of the approved mockup', () => {
    expect(distanceForZoom(56)).toBeCloseTo(5200, 0); // whole city, resetView()
    expect(distanceForZoom(OLD_CITY_ZOOM)).toBeCloseTo(640, -1); // the Old city button
    expect(distanceForZoom(2200)).toBeCloseTo(240, 0); // an incident, App.selectIncident
    expect(distanceForZoom(3300)).toBeCloseTo(150, 0); // followUnit()
  });

  // The Presenter writes zoom = 520 / span (km), clamped to 400..2200, to fit a station and an incident
  // that are `span` apart. The perspective camera sees about 1.23 times its distance across.
  it.each([0.3, 0.6, 1.0, 1.3])('frames a span of %s km as the Presenter asks', (span) => {
    const zoom = Math.max(400, Math.min(2200, 520 / span));
    const visible = 1.23 * distanceForZoom(zoom);
    expect(visible).toBeGreaterThanOrEqual(1.3 * span * 1000);
  });

  it('sits between its neighbours for the other values that the app writes', () => {
    const presenterFollow = distanceForZoom(2550);
    expect(presenterFollow).toBeLessThan(240);
    expect(presenterFollow).toBeGreaterThan(150);
    expect(distanceForZoom(1250)).toBeLessThan(640);
    expect(distanceForZoom(1250)).toBeGreaterThan(240);
    expect(distanceForZoom(620)).toBeGreaterThan(640); // focusAt(): wider than the old city view
    expect(distanceForZoom(120)).toBeLessThan(5200); // setZoneFocus()
    expect(distanceForZoom(120)).toBeGreaterThan(1500);
  });

  it('never gets farther when the zoom grows', () => {
    let last = Infinity;
    for (let zoom = MIN_ZOOM; zoom <= MAX_ZOOM; zoom = Math.ceil(zoom * 1.05)) {
      const d = distanceForZoom(zoom);
      expect(d).toBeLessThanOrEqual(last);
      last = d;
    }
  });

  it('stays inside the limits of the camera', () => {
    expect(distanceForZoom(0)).toBeLessThanOrEqual(MAX_DISTANCE);
    expect(distanceForZoom(1e9)).toBeGreaterThanOrEqual(MIN_DISTANCE);
    expect(distanceForZoom(Number.NaN)).toBeGreaterThanOrEqual(MIN_DISTANCE);
  });
});

describe('cameraGoal', () => {
  it('looks at the focus point, in metres', () => {
    expect(cameraGoal({ focusPoint: OLD_CITY, zoneFocus: null, zoom: OLD_CITY_ZOOM })).toEqual({
      x: OLD_CITY.x * 1000,
      z: OLD_CITY.z * 1000,
      distance: distanceForZoom(OLD_CITY_ZOOM),
    });
  });

  it('shows the whole city after resetView()', () => {
    const goal = cameraGoal({ focusPoint: null, zoneFocus: null, zoom: 56 });
    expect(goal.x).toBe(CITY_CENTRE.x * 1000);
    expect(goal.z).toBe(CITY_CENTRE.z * 1000);
    expect(goal.distance).toBeCloseTo(5200, 0);
  });

  it('looks at the zone when a zone is focused and no point is set', () => {
    const c = zoneCentroidXZ('north');
    const goal = cameraGoal({ focusPoint: null, zoneFocus: 'north', zoom: 120 });
    expect(goal.x).toBeCloseTo(c.x * 1000, 6);
    expect(goal.z).toBeCloseTo(c.z * 1000, 6);
  });

  it('prefers the focus point over the zone', () => {
    const goal = cameraGoal({ focusPoint: { x: 1, z: 2 }, zoneFocus: 'north', zoom: 2200 });
    expect([goal.x, goal.z]).toEqual([1000, 2000]);
  });
});

describe('zoomedDistance (the + and - buttons)', () => {
  it('scales the distance that the camera has now', () => {
    expect(zoomedDistance(1000, 0.7)).toBeCloseTo(700, 6);
    expect(zoomedDistance(1000, 1.4)).toBeCloseTo(1400, 6);
  });
  it('is clamped', () => {
    expect(zoomedDistance(MIN_DISTANCE, 0.7)).toBe(MIN_DISTANCE);
    expect(zoomedDistance(MAX_DISTANCE, 1.4)).toBe(MAX_DISTANCE);
  });
});

describe('fitView: the whole city in the part of the canvas that the View panel leaves free', () => {
  const zones = ZONE_GEO.map((zone) => {
    const [x, z] = projectLL(zone.centroid[0], zone.centroid[1]);
    return { x, z };
  });
  const canvas = { width: 1100, height: 650, margin: 36 };
  /** The free part of the canvas, in screen coordinates -1..1. */
  const free = (o: { width: number; height: number; margin: number; insetLeft: number; insetTop: number }) => ({
    xmin: -1 + (2 * (o.insetLeft + o.margin)) / o.width,
    xmax: 1 - (2 * o.margin) / o.width,
    ymin: -1 + (2 * o.margin) / o.height,
    ymax: 1 - (2 * (o.insetTop + o.margin)) / o.height,
  });
  const inside = (o: Parameters<typeof free>[0], points: { x: number; z: number }[], goal: ReturnType<typeof fitView>) => {
    const f = free(o);
    for (const p of points) {
      const v = project(goal, p, o.width / o.height);
      expect(v.depth).toBeGreaterThan(0);
      expect(v.x).toBeGreaterThanOrEqual(f.xmin - 1e-6);
      expect(v.x).toBeLessThanOrEqual(f.xmax + 1e-6);
      expect(v.y).toBeGreaterThanOrEqual(f.ymin - 1e-6);
      expect(v.y).toBeLessThanOrEqual(f.ymax + 1e-6);
    }
  };

  it('shows all five zone centres right of the open panel', () => {
    const o = { ...canvas, insetLeft: 270, insetTop: 0 };
    const goal = fitView(zones, o);
    inside(o, zones, goal);
    expect(goal.distance).toBeLessThanOrEqual(MAX_DISTANCE);
  });

  it('shows open incidents that lie outside the zone centres too', () => {
    const incidents = [{ x: 8.5, z: 3.9 }, { x: -9.4, z: -3.6 }, { x: 0.3, z: 0.1 }];
    const o = { ...canvas, insetLeft: 270, insetTop: 0 };
    const goal = fitView([...zones, ...incidents], o);
    inside(o, [...zones, ...incidents], goal);
    expect(goal.distance).toBeLessThanOrEqual(MAX_DISTANCE);
  });

  it('uses the width of a collapsed panel for the picture, and keeps it off the top strip', () => {
    const open = fitView(zones, { ...canvas, insetLeft: 270, insetTop: 0 });
    const o = { ...canvas, insetLeft: 0, insetTop: 60 };
    const collapsed = fitView(zones, o);
    inside(o, zones, collapsed);
    expect(collapsed.distance).toBeLessThanOrEqual(open.distance);
  });

  it('keeps the zones above what stands at the bottom', () => {
    const o = { ...canvas, insetLeft: 0, insetTop: 60, insetBottom: 120 };
    const goal = fitView(zones, o);
    inside(o, zones, goal);
    const lowest = Math.min(...zones.map((p) => project(goal, p, o.width / o.height).y));
    expect(lowest).toBeGreaterThanOrEqual(-1 + (2 * (o.insetBottom + o.margin)) / o.height - 1e-6);
  });

  it('stays near for a few close points and still looks at them', () => {
    const o = { ...canvas, insetLeft: 0, insetTop: 0 };
    const goal = fitView([{ x: -0.4, z: -0.1 }], o);
    expect(goal.distance).toBeLessThan(2000);
    inside(o, [{ x: -0.4, z: -0.1 }], goal);
  });
});

describe('lockDistance: the camera is locked on a vehicle and its whole route stays in the picture', () => {
  /** A bent route of about 3 km. */
  const route = [{ x: -1.2, z: 0.4 }, { x: -0.5, z: 0.5 }, { x: 0.1, z: -0.3 }, { x: 0.9, z: -0.9 }];
  const canvas = { width: 1100, height: 650, margin: 56, insetLeft: 0, insetTop: 110 };
  /** Where the camera of the scene draws the points, when it looks at `centre` (metres) from `dir`. */
  const drawn = (centre: { x: number; z: number }, dir: THREE.Vector3, distance: number, o = canvas) => {
    const camera = new THREE.PerspectiveCamera(42, o.width / o.height, 2, 42000);
    camera.position.copy(dir).multiplyScalar(distance).add(new THREE.Vector3(centre.x, 0, centre.z));
    camera.lookAt(centre.x, 0, centre.z);
    camera.updateMatrixWorld();
    return route.map((p) => {
      const v = new THREE.Vector3(p.x * 1000, 0, p.z * 1000).project(camera);
      return { left: ((v.x + 1) / 2) * o.width, top: ((1 - v.y) / 2) * o.height, front: v.z < 1 };
    });
  };
  const visible = (points: ReturnType<typeof drawn>, o = canvas) =>
    points.every((p) => p.front && p.left >= o.insetLeft + o.margin - 0.01 && p.left <= o.width - o.margin + 0.01 && p.top >= o.insetTop + o.margin - 0.01 && p.top <= o.height - o.margin + 0.01);
  const usual = new THREE.Vector3(...FOLLOW_DIRECTION).normalize();
  const places = [
    ['at the station', route[0]],
    ['on the way', route[2]],
    ['at the incident', route[3]],
  ] as const;

  it.each(places)('shows every point of the route while the vehicle is %s', (_where, at) => {
    const centre = { x: at.x * 1000, z: at.z * 1000 };
    const distance = lockDistance(centre, route, usual, canvas);
    expect(visible(drawn(centre, usual, distance))).toBe(true);
  });

  it.each(places)('is not farther away than needed while the vehicle is %s', (_where, at) => {
    const centre = { x: at.x * 1000, z: at.z * 1000 };
    const distance = lockDistance(centre, route, usual, canvas);
    expect(visible(drawn(centre, usual, distance * 0.97))).toBe(false);
  });

  it('still shows the route after a person has turned the camera', () => {
    const centre = { x: 100, z: -300 };
    for (const angle of [0.7, 2, 3.5, 5]) {
      const dir = usual.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
      expect(visible(drawn(centre, dir, lockDistance(centre, route, dir, canvas)))).toBe(true);
    }
  });

  it('keeps the route beside an open View panel', () => {
    const o = { ...canvas, insetLeft: 284, insetTop: 0 };
    const centre = { x: 100, z: -300 };
    expect(visible(drawn(centre, usual, lockDistance(centre, route, usual, o), o), o)).toBe(true);
  });

  it('keeps the route above what stands at the bottom', () => {
    const o = { ...canvas, insetTop: 0, insetBottom: 200 };
    for (const [, at] of places) {
      const centre = { x: at.x * 1000, z: at.z * 1000 };
      const points = drawn(centre, usual, lockDistance(centre, route, usual, o), o);
      expect(visible(points, o)).toBe(true);
      expect(Math.max(...points.map((p) => p.top))).toBeLessThanOrEqual(o.height - o.insetBottom - o.margin + 0.01);
    }
  });

  it('does not come closer than a normal follow on a very short route', () => {
    expect(lockDistance({ x: 0, z: 0 }, [{ x: 0, z: 0 }, { x: 0.02, z: 0 }], usual, canvas)).toBe(distanceForZoom(3300));
  });

  it('stays inside the limits of the camera when a panel covers the middle of a small canvas', () => {
    const distance = lockDistance({ x: 100, z: -300 }, route, usual, { width: 380, height: 500, margin: 56, insetLeft: 284, insetTop: 0 });
    expect(distance).toBeGreaterThan(MIN_DISTANCE);
    expect(distance).toBeLessThanOrEqual(MAX_DISTANCE);
  });
});

describe('cameraGoal with a fitted whole city', () => {
  const fit = { x: 1, z: 2, distance: 15000 };
  it('uses the fit only for the whole-city state of the store', () => {
    expect(cameraGoal({ focusPoint: null, zoneFocus: null, zoom: 56 }, fit)).toBe(fit);
    expect(cameraGoal({ focusPoint: { x: 0, z: 0 }, zoneFocus: null, zoom: 56 }, fit)).not.toBe(fit);
    expect(cameraGoal({ focusPoint: null, zoneFocus: 'north', zoom: 120 }, fit)).not.toBe(fit);
  });
});

describe('project: a point of the ground on the screen', () => {
  it('agrees with the camera of the scene', () => {
    const goal = { x: 300, z: -200, distance: 700 };
    const camera = new THREE.PerspectiveCamera(42, 1.6, 2, 42000);
    camera.position.set(...VIEW_DIRECTION).normalize().multiplyScalar(goal.distance).add(new THREE.Vector3(goal.x, 0, goal.z));
    camera.lookAt(goal.x, 0, goal.z);
    camera.updateMatrixWorld();
    for (const [x, z] of [[0.1, -0.3], [0.6, 0.1], [0.3, -0.2]]) {
      const real = new THREE.Vector3(x * 1000, 0, z * 1000).project(camera);
      const ours = project(goal, { x, z }, 1.6);
      expect(ours.x).toBeCloseTo(real.x, 5);
      expect(ours.y).toBeCloseTo(real.y, 5);
    }
  });
});
