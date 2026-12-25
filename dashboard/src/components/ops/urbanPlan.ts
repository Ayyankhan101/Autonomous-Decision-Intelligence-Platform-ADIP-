import raw from '../../data/peshawarBuildings.json?raw';

// Mapped building footprints (OpenStreetMap) of the old city, in kilometres of the city projection.
// Local metres are approximate. Keep horizontal geometry unscaled. The height exaggeration makes low rises legible.
// The 3D city (`../city`) draws them; illustrative houses around them are planned there.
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
