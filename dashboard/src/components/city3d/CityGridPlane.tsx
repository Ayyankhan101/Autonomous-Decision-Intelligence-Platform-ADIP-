import React from 'react';
import { useSimulationUiStore } from '../../stores/simulationUiStore';

export const CityGridPlane: React.FC = () => {
  const showGrid = useSimulationUiStore((s) => s.layers.grid);

  if (!showGrid) return null;

  return (
    <group position={[0, -0.05, 0]}>
      {/* Primary tactical grid */}
      <gridHelper
        args={[80, 80, '#93ad95', '#4c6b4a']}
        position={[0, 0, 0]}
      />

      {/* Grass ground receiver */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.08, 0]}>
        <planeGeometry args={[120, 120]} />
        <meshStandardMaterial
          color="#4a7c46"
          roughness={1}
          metalness={0}
          depthWrite={false}
        />
      </mesh>

      {/* Concentric distance radar rings */}
      {[10, 20, 30].map((radius) => (
        <mesh
          key={radius}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, -0.02, 0]}
        >
          <ringGeometry args={[radius - 0.05, radius, 64]} />
          <meshBasicMaterial
            color="#eaf5ea"
            transparent
            opacity={0.08}
            depthWrite={false}
          />
        </mesh>
      ))}
    </group>
  );
};
