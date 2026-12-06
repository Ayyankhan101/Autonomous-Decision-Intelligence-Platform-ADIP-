import { PESHAWAR_CENTER, zoneCentroid } from '../../data/peshawarZones';
import type { Zone } from '../../types/api';

export const LAT_SCALE = 95;
export const LON_SCALE = 95;

/**
 * Projects latitude and longitude coordinates into the 3D scene plane [x, y, z]
 * Centered around Peshawar Center (34.008°N, 71.578°E)
 */
export function projectGeoToScene(lat: number, lon: number, y = 0): [number, number, number] {
  const [clat, clon] = PESHAWAR_CENTER;
  return [(lon - clon) * LON_SCALE, y, -(lat - clat) * LAT_SCALE];
}

/**
 * Returns the [x, y, z] coordinates for a given zone centroid
 */
export function getZoneCenterPos(zone: Zone, y = 0): [number, number, number] {
  const [lat, lon] = zoneCentroid(zone);
  return projectGeoToScene(lat, lon, y);
}

/**
 * Hash function for deterministic positioning
 */
export function hashString(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return h >>> 0;
}
