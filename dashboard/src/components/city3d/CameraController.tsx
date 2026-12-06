import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { IncidentRecord } from '../../types/api';
import { projectGeoToScene, getZoneCenterPos, hashString } from './cityCoords';
import { useSimulationUiStore } from '../../stores/simulationUiStore';

interface CameraControllerProps {
  incidents: IncidentRecord[];
  selectedIncidentId: string | null;
}

export const CameraController: React.FC<CameraControllerProps> = ({
  incidents,
  selectedIncidentId,
}) => {
  const { camera } = useThree();
  const controlsRef = useRef<React.ComponentRef<typeof OrbitControls>>(null);

  const activeDistrict = useSimulationUiStore((s) => s.activeDistrict);
  const cameraPreset = useSimulationUiStore((s) => s.cameraPreset);

  const targetPosRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 0, 0));
  const targetCamRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 22, 24));
  const isTransitioningRef = useRef<boolean>(true);

  // When selectedIncidentId changes, compute its position and trigger smooth glide
  useEffect(() => {
    if (selectedIncidentId) {
      const inc = incidents.find((i) => i.incident_id === selectedIncidentId);
      if (inc) {
        let ix: number, iz: number;
        if (inc.lat != null && inc.lon != null) {
          const [x, , z] = projectGeoToScene(inc.lat, inc.lon, 0);
          ix = x;
          iz = z;
        } else {
          const [cx, , cz] = getZoneCenterPos(inc.zone, 0);
          const h = hashString(inc.incident_id);
          const angle = ((h & 0xffff) / 0xffff) * Math.PI * 2;
          const dist = 0.5 + (((h >> 16) & 0xffff) / 0xffff) * 1.5;
          ix = cx + Math.cos(angle) * dist;
          iz = cz + Math.sin(angle) * dist;
        }

        targetPosRef.current.set(ix, 0.4, iz);
        targetCamRef.current.set(ix + 3.5, 7.5, iz + 8.5);
        isTransitioningRef.current = true;
        return;
      }
    }

    if (activeDistrict) {
      const [dx, , dz] = getZoneCenterPos(activeDistrict, 0);
      targetPosRef.current.set(dx, 0.2, dz);
      targetCamRef.current.set(dx + 5, 14, dz + 14);
      isTransitioningRef.current = true;
      return;
    }

    // Default overview
    targetPosRef.current.set(0, 0, 0);
    targetCamRef.current.set(0, 22, 24);
    isTransitioningRef.current = true;
  }, [selectedIncidentId, activeDistrict, incidents, cameraPreset]);

  // Frame loop for camera interpolation
  useFrame((_, delta) => {
    if (!isTransitioningRef.current || !controlsRef.current) return;

    const lerpSpeed = Math.min(delta * 3.5, 0.15);

    camera.position.lerp(targetCamRef.current, lerpSpeed);
    controlsRef.current.target.lerp(targetPosRef.current, lerpSpeed);
    controlsRef.current.update();

    // Check convergence
    if (
      camera.position.distanceTo(targetCamRef.current) < 0.08 &&
      controlsRef.current.target.distanceTo(targetPosRef.current) < 0.08
    ) {
      isTransitioningRef.current = false;
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      enableDamping
      dampingFactor={0.06}
      maxPolarAngle={Math.PI / 2.1}
      minDistance={4}
      maxDistance={65}
      onStart={() => {
        // User manually interacted: cancel automated animation transition
        isTransitioningRef.current = false;
      }}
    />
  );
};
