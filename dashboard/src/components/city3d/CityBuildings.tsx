import React, { useMemo } from 'react';
import { getZoneCenterPos, hashString } from './cityCoords';
import type { Zone } from '../../types/api';
import { useSimulationUiStore } from '../../stores/simulationUiStore';

interface BuildingBlock {
  pos: [number, number, number];
  size: [number, number, number];
  color: string;
  emissive: string;
}

const DAYLIGHT_PALETTE = ['#8fa2b0', '#a3b4c0', '#7d919f', '#b7c5cf', '#68798a'];

export const CityBuildings: React.FC = () => {
  const showBuildings = useSimulationUiStore((s) => s.layers.buildings);

  const buildings: BuildingBlock[] = useMemo(() => {
    const list: BuildingBlock[] = [];
    const zones: { id: Zone; count: number; heightRange: [number, number]; spread: number; tint: string }[] = [
      { id: 'central', count: 28, heightRange: [0.8, 2.6], spread: 2.2, tint: '#0284c7' },
      { id: 'north', count: 18, heightRange: [0.6, 1.8], spread: 2.5, tint: '#059669' },
      { id: 'south', count: 22, heightRange: [0.5, 1.9], spread: 2.3, tint: '#7c3aed' },
      { id: 'east', count: 16, heightRange: [0.4, 1.4], spread: 2.6, tint: '#d97706' },
      { id: 'west', count: 14, heightRange: [0.4, 1.3], spread: 2.8, tint: '#e11d48' },
    ];

    for (const z of zones) {
      const center = getZoneCenterPos(z.id, 0);
      for (let i = 0; i < z.count; i++) {
        const seed = hashString(`${z.id}-${i}`);
        const angle = ((seed & 0xffff) / 0xffff) * Math.PI * 2;
        const dist = 0.4 + (((seed >> 16) & 0xffff) / 0xffff) * z.spread;

        const bx = center[0] + Math.cos(angle) * dist;
        const bz = center[2] + Math.sin(angle) * dist;

        const hSeed = hashString(`h-${z.id}-${i}`);
        const heightFactor = (hSeed & 0xffff) / 0xffff;
        const height = z.heightRange[0] + heightFactor * (z.heightRange[1] - z.heightRange[0]);

        const wSeed = hashString(`w-${z.id}-${i}`);
        const width = 0.35 + ((wSeed & 0xff) / 0xff) * 0.45;
        const depth = 0.35 + (((wSeed >> 8) & 0xff) / 0xff) * 0.45;

        const cSeed = hashString(`c-${z.id}-${i}`);
        list.push({
          pos: [bx, height / 2 + 0.01, bz],
          size: [width, height, depth],
          color: DAYLIGHT_PALETTE[(cSeed >>> 3) % DAYLIGHT_PALETTE.length],
          emissive: z.tint,
        });
      }
    }
    return list;
  }, []);

  if (!showBuildings) return null;

  return (
    <group>
      {buildings.map((b, idx) => (
        <mesh key={idx} position={b.pos}>
          <boxGeometry args={b.size} />
          <meshStandardMaterial
            color={b.color}
            emissive={b.emissive}
            emissiveIntensity={0.12}
            roughness={0.75}
            metalness={0.1}
          />
        </mesh>
      ))}
    </group>
  );
};
