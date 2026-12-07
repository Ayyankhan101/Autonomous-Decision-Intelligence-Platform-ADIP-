import React from 'react';

export interface ResourceVehicleProps {
  position: [number, number, number];
  /** Heading in radians about the world Y axis (0 faces +Z). */
  heading?: number;
  color?: string;
  braking?: boolean;
  scale?: number;
  showLights?: boolean;
}

const WHEELS: [number, number, number][] = [
  [-0.4, 0.1, 0.4],
  [0.4, 0.1, 0.4],
  [-0.4, 0.1, -0.4],
  [0.4, 0.1, -0.4],
];

/**
 * Vendored + adapted from city-simulator's `Car`.
 * Mesh only: the free-roaming lane/wrap/collision logic is removed. Callers
 * (Phase 6 `sim/dispatch`) drive `position`/`heading`, and `braking` is a plain
 * reactive prop rather than a ref read during render.
 */
export const ResourceVehicle: React.FC<ResourceVehicleProps> = ({
  position,
  heading = 0,
  color = '#e53935',
  braking = false,
  scale = 1,
  showLights = true,
}) => {
  const brakeIntensity = braking ? 2 : 0.2;

  return (
    <group position={position} rotation={[0, heading, 0]} scale={scale}>
      {/* Body */}
      <mesh position={[0, 0.2, 0]} castShadow>
        <boxGeometry args={[0.8, 0.3, 1.5]} />
        <meshStandardMaterial color={color} metalness={0.6} roughness={0.4} />
      </mesh>

      {/* Cabin */}
      <mesh position={[0, 0.45, -0.1]} castShadow>
        <boxGeometry args={[0.7, 0.25, 0.8]} />
        <meshStandardMaterial color={color} metalness={0.6} roughness={0.4} />
      </mesh>

      {showLights && (
        <>
          {/* Headlights */}
          <mesh position={[0.25, 0.2, 0.76]}>
            <sphereGeometry args={[0.08, 8, 8]} />
            <meshStandardMaterial color="#ffffff" emissive="#ffffff" emissiveIntensity={1} />
          </mesh>
          <mesh position={[-0.25, 0.2, 0.76]}>
            <sphereGeometry args={[0.08, 8, 8]} />
            <meshStandardMaterial color="#ffffff" emissive="#ffffff" emissiveIntensity={1} />
          </mesh>

          {/* Brake lights */}
          <mesh position={[0.25, 0.2, -0.76]}>
            <sphereGeometry args={[0.06, 8, 8]} />
            <meshStandardMaterial color="#ff0000" emissive="#ff0000" emissiveIntensity={brakeIntensity} />
          </mesh>
          <mesh position={[-0.25, 0.2, -0.76]}>
            <sphereGeometry args={[0.06, 8, 8]} />
            <meshStandardMaterial color="#ff0000" emissive="#ff0000" emissiveIntensity={brakeIntensity} />
          </mesh>
        </>
      )}

      {/* Wheels */}
      {WHEELS.map((pos, i) => (
        <mesh key={i} position={pos} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.12, 0.12, 0.1, 16]} />
          <meshStandardMaterial color="#1a1a1a" roughness={0.8} />
        </mesh>
      ))}
    </group>
  );
};
