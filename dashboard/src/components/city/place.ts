/** Where a vehicle is drawn, relative to the position that the data gives it. All numbers are metres. */
export interface Placement {
  x: number;
  z: number;
  /** Radians, 0 faces +z (south). */
  heading: number;
}

/** Vehicles park beside their station and drive on the left of the road line, as in Pakistan. */
export function placeUnit(
  point: { x: number; z: number; heading: number | null },
  { parked, slot, atScene }: { parked: boolean; slot: number; atScene: boolean },
): Placement {
  const x = point.x * 1000;
  const z = point.z * 1000;
  if (parked) return { x: x + 14 + slot * 4.2, z: z + 16, heading: 0.2 };
  const h = point.heading ?? 0;
  // At the scene the vehicle stops 13 m short, so it does not hide the incident.
  const back = atScene ? 13 : 0;
  return {
    x: x + Math.cos(h) * 2.4 - Math.sin(h) * back,
    z: z - Math.sin(h) * 2.4 - Math.cos(h) * back,
    heading: h,
  };
}
