import * as THREE from 'three';
import { nearbyRoof } from './urbanPlan';
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { IncidentType } from '../../types/api';

// Illustrative symbols at the report coordinate, never a propagation model.
export function IncidentEffects({
  category,
  paused,
  color,
  x,
  z,
}: {
  x: number;
  z: number;
  category: IncidentType;
  paused: boolean;
  color: string;
}) {
  const roof = useMemo(
    () => (category === 'fire' ? nearbyRoof(x, z) : undefined),
    [category, x, z],
  );
  const shape = useMemo(
    () =>
      roof &&
      new THREE.Shape(roof.outline.map(([u, v]) => new THREE.Vector2(u, -v))),
    [roof],
  );
  const smokeTexture = useMemo(() => {
    if (category !== 'fire') return null;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const context = canvas.getContext('2d');
    if (!context) return null;
    const gradient = context.createRadialGradient(32, 32, 4, 32, 32, 31);
    gradient.addColorStop(0, 'rgba(204,212,225,.88)');
    gradient.addColorStop(0.48, 'rgba(165,175,196,.56)');
    gradient.addColorStop(1, 'rgba(154,169,195,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(canvas);
  }, [category]);
  useEffect(() => () => smokeTexture?.dispose(), [smokeTexture]);
  const pulse = useRef<THREE.Group>(null);
  const smoke = useRef<THREE.Group>(null);
  const elapsed = useRef(0);
  useFrame((_, dt) => {
    if (paused || !pulse.current) return;
    elapsed.current += Math.min(dt, 0.05);
    smoke.current?.children.forEach((p, i) => {
      const t = (elapsed.current * 0.33 + i / 5) % 1;
      p.position.set(t * 0.013, 0.01 + t * 0.044, Math.sin(t * 6) * 0.002);
      p.scale.setScalar(0.011 + t * 0.025);
      if (p instanceof THREE.Sprite)
        p.material.opacity = Math.sin(t * Math.PI) * 0.72;
    });
    if (category === 'flood') {
      pulse.current.scale.setScalar(
        1 + Math.sin(elapsed.current * 2.2) * 0.045,
      );
      return;
    }
    pulse.current.scale.y = 1 + 0.14 * Math.sin(elapsed.current * 4);
    pulse.current.rotation.y = Math.sin(elapsed.current * 1.4) * 0.08;
  });
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.001, 0]}>
        <ringGeometry args={[0.027, 0.029, 40]} />
        <meshBasicMaterial color={color} transparent opacity={0.88} />
      </mesh>
      {category === 'fire' ? (
        <>
          <group
            position={
              roof ? [roof.x, roof.height + 0.0006, roof.z] : [0, 0.001, 0]
            }
          >
            {shape && (
              <mesh rotation={[-Math.PI / 2, 0, 0]}>
                <shapeGeometry args={[shape]} />
                <meshBasicMaterial
                  side={THREE.DoubleSide}
                  color="#ff8138"
                  transparent
                  opacity={0.78}
                />
              </mesh>
            )}
            <group ref={smoke}>
              {[0, 1, 2, 3, 4].map((i) => (
                <sprite
                  key={i}
                  position={[i * 0.002, 0.012 + i * 0.009, 0]}
                  scale={0.013 + i * 0.004}
                >
                  <spriteMaterial
                    map={smokeTexture}
                    color="#8592a9"
                    transparent
                    opacity={0.64 - i * 0.07}
                    depthWrite={false}
                  />
                </sprite>
              ))}
            </group>
            <group ref={pulse}>
              {[-1, 0, 1].map((i) => (
                <mesh key={i} position={[i * 0.005, 0.006, 0]}>
                  <coneGeometry args={[0.005, i === 0 ? 0.021 : 0.014, 7]} />
                  <meshBasicMaterial color={i === 0 ? '#ffe598' : '#f56131'} />
                </mesh>
              ))}
            </group>
          </group>
        </>
      ) : category === 'flood' ? (
        <group ref={pulse}>
          <mesh position={[0, 0.002, 0]} scale={[1, 0.08, 0.7]}>
            <sphereGeometry args={[0.031, 20, 8]} />
            <meshStandardMaterial
              color="#139fda"
              transparent
              opacity={0.68}
              roughness={0.12}
            />
          </mesh>
        </group>
      ) : (
        <group ref={pulse}>
          <mesh position={[0, 0.0006, 0]}>
            <boxGeometry args={[0.011, 0.0003, 0.054]} />
            <meshBasicMaterial color="#fa8325" transparent opacity={0.55} />
          </mesh>
          {Array.from({ length: category === 'accident' ? 2 : 6 }, (_, i) => (
            <group
              key={i}
              rotation={[0, category === 'accident' ? i * 1.1 : 0, 0]}
              position={[
                ((i % 2) - 0.5) * 0.005,
                0.001,
                (Math.floor(i / 2) - 1) * 0.008,
              ]}
            >
              <mesh>
                <boxGeometry args={[0.003, 0.002, 0.006]} />
                <meshStandardMaterial color={i % 2 ? '#a23c31' : '#cbd5e1'} />
              </mesh>
              <mesh position={[0, 0.0013, 0]}>
                <boxGeometry args={[0.0026, 0.0012, 0.003]} />
                <meshStandardMaterial color="#214158" />
              </mesh>
              {[-1, 1].map((side) =>
                [-1, 1].map((axle) => (
                  <mesh
                    key={side + ':' + axle}
                    position={[side * 0.0015, 0, axle * 0.0018]}
                  >
                    <sphereGeometry args={[0.0006, 6, 4]} />
                    <meshBasicMaterial color="#131d2c" />
                  </mesh>
                )),
              )}
              <mesh position={[0, 0.0015, -0.002]}>
                <boxGeometry args={[0.003, 0.0007, 0.0007]} />
                <meshBasicMaterial color="#ffac26" />
              </mesh>
            </group>
          ))}
        </group>
      )}
    </group>
  );
}
