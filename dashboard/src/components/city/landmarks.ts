import { projectLL } from '../ops/opsData';
import type { Pt } from '../ops/opsRouter';

export interface Landmark {
  name: string;
  kind: 'fort' | 'mosque' | 'tower';
  /** Kilometres, the projection of the whole app. */
  pos: Pt;
  /** Radius in kilometres that is kept free of illustrative houses. */
  clear: number;
}

const at = (lat: number, lon: number): Pt => {
  const [x, z] = projectLL(lat, lon);
  return { x, z };
};

/** Coordinates from the Wikipedia pages of each landmark. The shapes in 3D are illustrative. */
export const LANDMARKS: readonly Landmark[] = [
  { name: 'Bala Hisar Fort', kind: 'fort', pos: at(34.0128, 71.5697), clear: 0.13 },
  { name: 'Mahabat Khan Mosque', kind: 'mosque', pos: at(34.0107, 71.5732), clear: 0.034 },
  { name: 'Clock Tower', kind: 'tower', pos: at(34.0098, 71.5758), clear: 0.014 },
];
