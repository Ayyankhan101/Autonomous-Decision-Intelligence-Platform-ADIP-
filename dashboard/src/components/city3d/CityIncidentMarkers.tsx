import React, { useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import type { DecisionRecord, IncidentRecord, Priority } from '../../types/api';
import { projectGeoToScene, getZoneCenterPos, hashString } from './cityCoords';
import { useSimulationUiStore } from '../../stores/simulationUiStore';
import { peekPlaybackElapsed } from '../../sim/playbackClock';
import { Flame, LifeBuoy, ShieldAlert, Truck, Wind } from 'lucide-react';

interface CityIncidentMarkersProps {
  incidents: IncidentRecord[];
  decisions: DecisionRecord[];
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
}

const PRIORITY_HEX: Record<Priority, string> = {
  CRITICAL: '#f43f5e',
  HIGH: '#f59e0b',
  MEDIUM: '#eab308',
  LOW: '#38bdf8',
};

const TYPE_ICONS: Record<string, React.ReactNode> = {
  accident: <LifeBuoy className="w-3.5 h-3.5 text-rose-400" />,
  fire: <Flame className="w-3.5 h-3.5 text-orange-400" />,
  flood: <Wind className="w-3.5 h-3.5 text-cyan-400" />,
  traffic_spike: <Truck className="w-3.5 h-3.5 text-amber-400" />,
};

function IncidentBeacon({
  incident,
  decision,
  selected,
  onSelect,
}: {
  incident: IncidentRecord;
  decision?: DecisionRecord;
  selected: boolean;
  onSelect: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const ringRef = useRef<THREE.Mesh>(null);
  const auraRef = useRef<THREE.Mesh>(null);

  const priority: Priority = decision?.priority ?? 'MEDIUM';
  const color = PRIORITY_HEX[priority] || '#38bdf8';

  const position = useMemo(() => {
    if (incident.lat != null && incident.lon != null) {
      return projectGeoToScene(incident.lat, incident.lon, 0);
    }
    const center = getZoneCenterPos(incident.zone, 0);
    const h = hashString(incident.incident_id);
    const angle = ((h & 0xffff) / 0xffff) * Math.PI * 2;
    const dist = 0.5 + (((h >> 16) & 0xffff) / 0xffff) * 1.5;
    return [center[0] + Math.cos(angle) * dist, 0, center[2] + Math.sin(angle) * dist] as [number, number, number];
  }, [incident]);

  useFrame(() => {
    const t = peekPlaybackElapsed();
    if (ringRef.current) {
      const scale = 1 + (Math.sin(t * 3.5) + 1) * 0.8;
      ringRef.current.scale.set(scale, scale, 1);
    }
    if (auraRef.current && selected) {
      auraRef.current.rotation.z += 0.03;
    }
  });

  return (
    <group position={position}>
      {/* Click / Hover Target */}
      <mesh
        position={[0, 1.2, 0]}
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
          onSelect();
        }}
      >
        <cylinderGeometry args={[0.7, 0.7, 2.8, 12]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {/* Ground Glow Ring (Pulsing) */}
      <mesh ref={ringRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.05, 0]}>
        <ringGeometry args={[0.35, 0.55, 32]} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={selected ? 0.9 : hovered ? 0.75 : 0.45}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Vertical Holographic Spire Beam */}
      <mesh position={[0, 1.8, 0]}>
        <cylinderGeometry args={[0.04, 0.12, 3.6, 12]} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={selected ? 0.95 : hovered ? 0.8 : 0.5}
        />
      </mesh>

      {/* Beacon Diamond Core */}
      <mesh position={[0, 3.6, 0]}>
        <octahedronGeometry args={[selected ? 0.32 : 0.22, 0]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={selected ? 2.5 : 1.2}
          roughness={0.2}
          metalness={0.8}
        />
      </mesh>

      {/* Selected Indicator Aura */}
      {selected && (
        <mesh ref={auraRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.06, 0]}>
          <ringGeometry args={[0.8, 0.95, 32]} />
          <meshBasicMaterial color="#ffffff" transparent opacity={0.8} depthWrite={false} />
        </mesh>
      )}

      {/* Hover & Selection Tooltip HUD */}
      {(hovered || selected) && (
        <Html position={[0, 4.3, 0]} center distanceFactor={18}>
          <div className="hud-panel px-2.5 py-1.5 rounded-lg border border-cyan-400/60 shadow-xl text-left pointer-events-none whitespace-nowrap z-50">
            <div className="flex items-center gap-1.5 mb-0.5">
              {TYPE_ICONS[incident.incident_type]}
              <span className="font-mono font-bold text-xs text-white">
                {incident.incident_id}
              </span>
              <span
                className="text-[9px] font-mono font-bold px-1 py-0.2 rounded"
                style={{ backgroundColor: `${color}30`, color }}
              >
                {priority}
              </span>
            </div>
            <div className="text-[10px] font-mono text-slate-300 flex items-center gap-2">
              <span className="capitalize">{incident.zone} District</span>
              {decision?.state && (
                <span className="text-cyan-300 font-semibold">
                  [{decision.state}]
                </span>
              )}
            </div>
            {incident.validation_status === 'hard_rejected' && (
              <div className="text-[9px] font-mono text-rose-300 flex items-center gap-1 mt-0.5">
                <ShieldAlert className="w-2.5 h-2.5" /> BAD DATA HOLD
              </div>
            )}
          </div>
        </Html>
      )}
    </group>
  );
}

export const CityIncidentMarkers: React.FC<CityIncidentMarkersProps> = ({
  incidents,
  decisions,
  selectedIncidentId,
  onSelectIncident,
}) => {
  const showIncidents = useSimulationUiStore((s) => s.layers.incidents);

  const decisionMap = useMemo(() => {
    const map = new Map<string, DecisionRecord>();
    for (const d of decisions) map.set(d.incident_id, d);
    return map;
  }, [decisions]);

  if (!showIncidents) return null;

  return (
    <group>
      {incidents.map((inc) => (
        <IncidentBeacon
          key={inc.incident_id}
          incident={inc}
          decision={decisionMap.get(inc.incident_id)}
          selected={inc.incident_id === selectedIncidentId}
          onSelect={() => onSelectIncident(inc.incident_id)}
        />
      ))}
    </group>
  );
};
