import React from 'react';

export interface StreetLampProps {
  position: [number, number, number];
  /** Optional real point light. Off by default — a full lamp field would flood
   *  the scene with dynamic lights. Enable only on a small curated subset. */
  light?: boolean;
  intensity?: number;
  distance?: number;
}

/**
 * Vendored + adapted from city-simulator's `StreetLamp`.
 * Visual only; the per-lamp pointLight is opt-in so a full lamp field does not
 * blow the dynamic-light budget.
 */
export const StreetLamp: React.FC<StreetLampProps> = ({
  position,
  light = false,
  intensity = 5,
  distance = 8,
}) => {
  return (
    <group position={position}>
      {/* Pole */}
      <mesh position={[0, 2, 0]} castShadow>
        <cylinderGeometry args={[0.05, 0.08, 4, 8]} />
        <meshStandardMaterial color="#444444" metalness={0.8} roughness={0.35} />
      </mesh>

      {/* Lamp arm */}
      <mesh position={[0.3, 3.8, 0]} rotation={[0, 0, Math.PI / 4]}>
        <cylinderGeometry args={[0.03, 0.03, 0.8, 8]} />
        <meshStandardMaterial color="#444444" metalness={0.8} roughness={0.35} />
      </mesh>

      {/* Lamp head */}
      <mesh position={[0.5, 3.7, 0]}>
        <sphereGeometry args={[0.15, 16, 16]} />
        <meshStandardMaterial color="#ffeecc" emissive="#ffaa00" emissiveIntensity={2} />
      </mesh>

      {light && (
        <pointLight position={[0.5, 3.7, 0]} color="#ffaa00" intensity={intensity} distance={distance} />
      )}
    </group>
  );
};
