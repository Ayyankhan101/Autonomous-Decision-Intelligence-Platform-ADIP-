import raw from '../../data/peshawarBuildings.json?raw';
import { streets } from '../../data/streets';

// Local metres are approximate in the original city projection. Keep horizontal
// geometry unscaled. The thematic height exaggeration makes low rises legible.
const metre = 0.001;
export type Point = [number, number];
export type Lot = { path: Point[]; height: number; id: number };
const buildings: number[][] = JSON.parse(raw);
export const footprints: Lot[] = buildings.map(([id, height, ...coords]) => {
  const path: Point[] = [];
  for (let i = 0; i < coords.length; i += 2)
    path.push([coords[i] * metre, coords[i + 1] * metre]);
  return { id, path, height: (height || 3.2 * (2 + (id % 4))) * metre * 1.6 };
});
// Outside the extract, illustrative parcels face the mapped arterial. Reject
// candidates near another street or occupied parcel via a sparse spatial grid.
function contextPlan() {
  const occupied = new Set<string>(),
    lots: Lot[] = [],
    trees: Point[] = [],
    lights: Point[] = [];
  const cell = (x: number, z: number) =>
    Math.floor(x / 0.014) + ',' + Math.floor(z / 0.014);
  for (const { pts, cls } of streets)
    for (let i = 1; i < pts.length; i++) {
      const [x, z] = pts[i - 1],
        [a, b] = pts[i],
        steps = Math.ceil(Math.hypot(a - x, b - z) / 0.008);
      if (!steps) continue;
      const margin =
        cls === 'local'
          ? 0
          : cls === 'motorway' || cls === 'trunk'
            ? 0.016
            : 0.009;
      const length = Math.hypot(a - x, b - z);
      for (let j = 0; j <= steps; j++) {
        const cx = x + ((a - x) * j) / steps,
          cz = z + ((b - z) * j) / steps;
        occupied.add(cell(cx, cz));
        if (margin)
          for (const side of [-1, 1])
            occupied.add(
              cell(
                cx + (side * margin * (b - z)) / length,
                cz - (side * margin * (a - x)) / length,
              ),
            );
      }
    }
  for (const { path } of footprints) {
    const xs = path.map((p) => p[0]),
      zs = path.map((p) => p[1]);
    const maxX = Math.max(...xs),
      maxZ = Math.max(...zs);
    for (let x = Math.min(...xs); x <= maxX + 0.012; x += 0.012)
      for (let z = Math.min(...zs); z <= maxZ + 0.012; z += 0.012)
        occupied.add(cell(x, z));
  }
  for (const { pts, id, cls } of streets)
    for (let i = 1; i < pts.length; i++) {
      const [x, z] = pts[i - 1],
        [a, b] = pts[i],
        len = Math.hypot(a - x, b - z);
      const ux = (a - x) / len,
        uz = (b - z) / len;
      const local = cls === 'local';
      for (let j = local ? 0.008 : 0.018; j < len; j += local ? 0.025 : 0.046)
        for (const s of [-1, 1]) {
          const seed = Math.abs(id + i * 29 + Math.round(j * 930) + s);
          const d =
              s *
              (cls === 'local'
                ? 0.027 + (seed % 4) * 0.006
                : 0.068 + (seed % 6) * 0.012),
            cx = x + ux * j - uz * d,
            cz = z + uz * j + ux * d;
          if (Math.abs(cx) > 13 || Math.abs(cz) > 8) continue;
          let blocked = false;
          for (const dx of [-0.014, 0, 0.014])
            for (const dz of [-0.014, 0, 0.014])
              if (occupied.has(cell(cx + dx, cz + dz))) blocked = true;
          if (blocked) {
            // A smaller verge is enough for a single tree, away from mapped footprints.
            if (seed % 11 === 0 && !occupied.has(cell(cx, cz))) {
              trees.push([cx, cz]);
              occupied.add(cell(cx, cz));
            }
            continue;
          }
          occupied.add(cell(cx, cz));
          if (seed % 5 === 0) {
            trees.push([cx, cz]);
            continue;
          }
          const w = 0.005 + (seed % 5) * 0.0007,
            h = 0.005 + (seed % 4) * 0.0008;
          const path: Point[] = [
            [-w, h],
            [w, h],
            [w, -h],
            [-w, -h],
          ].map(([u, v]) => [cx + u * ux - v * uz, cz + u * uz + v * ux]);
          lots.push({
            id: seed,
            height: local
              ? 0.008 + (seed % 7) * 0.002
              : 0.012 + (seed % 11) * 0.0025 + (seed % 13 === 0 ? 0.024 : 0),
            path,
          });
          if (!local && seed % 7 === 0)
            lights.push([cx + uz * s * 0.04, cz - ux * s * 0.04]);
        }
    }
  // Fill otherwise empty parcels around the demonstration neighborhood.
  // Leave an additional grid cell between scenery and mapped road centerlines.
  for (let row = 0; row < 48; row++) {
    for (let column = 0; column < 66; column++) {
      const x = -1.22 + column * 0.024;
      const z = -0.56 + row * 0.024;
      const seed = (column * 73 + row * 131) % 997;
      if (seed % 7 === 0) continue;
      const offsets = [-0.014, 0, 0.014];
      if (
        offsets.some((dx) =>
          offsets.some((dz) => occupied.has(cell(x + dx, z + dz))),
        )
      )
        continue;
      occupied.add(cell(x, z));
      if (seed % 13 === 0) {
        trees.push([x, z]);
        continue;
      }
      const width = 0.005 + (seed % 5) * 0.001;
      const depth = 0.005 + (seed % 4) * 0.0013;
      lots.push({
        id: seed,
        height: 0.008 + (seed % 10) * 0.002 + (seed % 19 === 0 ? 0.021 : 0),
        path: [
          [x - width, z - depth],
          [x + width, z - depth],
          [x + width, z + depth],
          [x - width, z + depth],
        ],
      });
    }
  }
  return { trees, lights, lots };
}
export const plan = contextPlan();

// Only for visual context. Never change the reported location or route target.
export function nearbyRoof(x: number, z: number) {
  let best = 0.048;
  let result:
    | { x: number; z: number; height: number; outline: Point[] }
    | undefined;
  for (const lots of [footprints, plan.lots])
    for (const { path, height } of lots) {
      if (Math.hypot(path[0][0] - x, path[0][1] - z) > 0.14) continue;
      const cx = path.reduce((sum, p) => sum + p[0], 0) / path.length;
      const cz = path.reduce((sum, p) => sum + p[1], 0) / path.length;
      const distance = Math.hypot(cx - x, cz - z);
      if (distance < best) {
        best = distance;
        result = {
          x: cx - x,
          z: cz - z,
          height,
          outline: path.map(([a, b]) => [a - cx, b - cz]),
        };
      }
    }
  return result;
}
