import React, { useMemo, useState } from 'react';
import * as THREE from 'three';
import { Line, Text } from '@react-three/drei';
import { ZONE_GEO } from '../../data/peshawarZones';
import { projectGeoToScene } from './cityCoords';
import type { Zone } from '../../types/api';
import { useSimulationUiStore } from '../../stores/simulationUiStore';

const DISTRICT_COLORS: Record<Zone, { base: string; border: string; glow: string }> = {
  central: { base: '#0369a1', border: '#00f0ff', glow: '#38bdf8' },
  north: { base: '#047857', border: '#10b981', glow: '#34d399' },
  south: { base: '#6d28d9', border: '#8b5cf6', glow: '#a78bfa' },
  east: { base: '#b45309', border: '#f59e0b', glow: '#fbbf24' },
  west: { base: '#be123c', border: '#f43f5e', glow: '#fb7185' },
};

function DistrictPlateItem({
  id,
  name,
  description,
  polygon,
  centroid,
}: {
  id: Zone;
  name: string;
  description: string;
  polygon: [number, number][];
  centroid: [number, number];
}) {
  const [hovered, setHovered] = useState(false);
  const activeDistrict = useSimulationUiStore((s) => s.activeDistrict);
  const setActiveDistrict = useSimulationUiStore((s) => s.setActiveDistrict);
  const showLabels = useSimulationUiStore((s) => s.layers.labels);

  const isSelected = activeDistrict === id;
  const colors = DISTRICT_COLORS[id] || DISTRICT_COLORS.central;

  const { shape, edgePoints, centerPos } = useMemo(() => {
    const pts = polygon.map(([lat, lon]) => {
      const [x, , z] = projectGeoToScene(lat, lon);
      return [x, -z] as [number, number];
    });

    const s = new THREE.Shape();
    pts.forEach(([x, y], i) => {
      if (i === 0) s.moveTo(x, y);
      else s.lineTo(x, y);
    });
    s.closePath();

    const edgePoints: [number, number, number][] = pts.map(([x, y]) => [x, 0.02, -y]);
    edgePoints.push([pts[0][0], 0.02, -pts[0][1]]);

    const [cx, , cz] = projectGeoToScene(centroid[0], centroid[1], 0.03);
    return { shape: s, edgePoints, centerPos: [cx, 0.03, cz] as [number, number, number] };
  }, [polygon, centroid]);

  return (
    <group>
      {/* Plate Surface */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.005, 0]}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          setHovered(false);
          document.body.style.cursor = 'auto';
        }}
        onClick={(e) => {
          e.stopPropagation();
          setActiveDistrict(isSelected ? null : id);
        }}
      >
        <shapeGeometry args={[shape]} />
        <meshStandardMaterial
          color={colors.base}
          transparent
          opacity={isSelected ? 0.28 : hovered ? 0.2 : 0.09}
          roughness={0.6}
          metalness={0.2}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Neon Edge Boundary */}
      <Line
        points={edgePoints}
        color={isSelected ? '#ffffff' : hovered ? colors.glow : colors.border}
        lineWidth={isSelected ? 2.5 : hovered ? 2.0 : 1.4}
        transparent
        opacity={isSelected ? 0.95 : hovered ? 0.85 : 0.55}
      />

      {/* Floating Holographic District Name */}
      {showLabels && (
        <group position={centerPos}>
          <Text
            position={[0, 0.4, 0]}
            rotation={[-Math.PI / 3, 0, 0]}
            fontSize={0.65}
            color={isSelected ? '#ffffff' : colors.glow}
            anchorX="center"
            anchorY="middle"
            outlineWidth={0.03}
            outlineColor="#050811"
            fillOpacity={isSelected ? 1.0 : 0.85}
          >
            {name.toUpperCase()}
          </Text>
          <Text
            position={[0, 0.05, 0.3]}
            rotation={[-Math.PI / 3, 0, 0]}
            fontSize={0.3}
            color="#94a3b8"
            anchorX="center"
            anchorY="middle"
            fillOpacity={isSelected ? 0.9 : 0.6}
          >
            {description}
          </Text>
        </group>
      )}
    </group>
  );
}

export const CityDistrictPlates: React.FC = () => {
  const showDistricts = useSimulationUiStore((s) => s.layers.districts);

  if (!showDistricts) return null;

  return (
    <group>
      {ZONE_GEO.map((z) => (
        <DistrictPlateItem
          key={z.id}
          id={z.id}
          name={z.name}
          description={z.description}
          polygon={z.polygon}
          centroid={z.centroid}
        />
      ))}
    </group>
  );
};
