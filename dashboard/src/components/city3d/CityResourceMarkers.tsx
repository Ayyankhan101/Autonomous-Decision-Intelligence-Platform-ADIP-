import React, { useMemo, useState } from 'react';
import { Html, Line } from '@react-three/drei';
import type { DecisionRecord, IncidentRecord, Resource, ResourceType } from '../../types/api';
import { projectGeoToScene, getZoneCenterPos, hashString } from './cityCoords';
import { deployedIncidentId, isDeployed } from '../../lib/unitAssignment';
import { useSimulationUiStore } from '../../stores/simulationUiStore';
import { Flame, LifeBuoy, Shield, Truck, Wind } from 'lucide-react';

interface CityResourceMarkersProps {
  resources: Resource[];
  incidents: IncidentRecord[];
  decisions: DecisionRecord[];
  selectedIncidentId: string | null;
}

const ICONS: Record<ResourceType, React.ReactNode> = {
  ambulance: <LifeBuoy className="w-3.5 h-3.5 text-rose-400" />,
  fire_truck: <Flame className="w-3.5 h-3.5 text-orange-400" />,
  police_unit: <Shield className="w-3.5 h-3.5 text-blue-400" />,
  flood_response_unit: <Wind className="w-3.5 h-3.5 text-cyan-400" />,
  traffic_management_unit: <Truck className="w-3.5 h-3.5 text-yellow-400" />,
};

function ResourceUnitModel({ type }: { type: ResourceType }) {
  switch (type) {
    case 'ambulance':
      return (
        <group>
          <mesh position={[0, 0.2, 0]}>
            <boxGeometry args={[0.5, 0.35, 0.8]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.3} metalness={0.4} />
          </mesh>
          <mesh position={[0, 0.42, 0]}>
            <boxGeometry args={[0.2, 0.08, 0.2]} />
            <meshBasicMaterial color="#ef4444" />
          </mesh>
        </group>
      );
    case 'fire_truck':
      return (
        <group>
          <mesh position={[0, 0.25, 0]}>
            <boxGeometry args={[0.55, 0.42, 1.0]} />
            <meshStandardMaterial color="#dc2626" roughness={0.4} metalness={0.5} />
          </mesh>
          <mesh position={[0, 0.5, -0.1]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.08, 0.08, 0.7, 8]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.8} />
          </mesh>
        </group>
      );
    case 'police_unit':
      return (
        <group>
          <mesh position={[0, 0.16, 0]}>
            <boxGeometry args={[0.45, 0.24, 0.75]} />
            <meshStandardMaterial color="#1e293b" roughness={0.2} metalness={0.7} />
          </mesh>
          <mesh position={[0, 0.3, 0]}>
            <boxGeometry args={[0.25, 0.06, 0.12]} />
            <meshBasicMaterial color="#3b82f6" />
          </mesh>
        </group>
      );
    case 'flood_response_unit':
      return (
        <group>
          <mesh position={[0, 0.18, 0]}>
            <cylinderGeometry args={[0.3, 0.35, 0.3, 8]} />
            <meshStandardMaterial color="#0891b2" roughness={0.3} metalness={0.5} />
          </mesh>
          <mesh position={[0, 0.38, 0]}>
            <sphereGeometry args={[0.15, 8, 8]} />
            <meshBasicMaterial color="#22d3ee" />
          </mesh>
        </group>
      );
    case 'traffic_management_unit':
      return (
        <group>
          <mesh position={[0, 0.2, 0]}>
            <boxGeometry args={[0.5, 0.3, 0.7]} />
            <meshStandardMaterial color="#ca8a04" roughness={0.4} metalness={0.4} />
          </mesh>
          <mesh position={[0, 0.4, 0]}>
            <coneGeometry args={[0.15, 0.25, 8]} />
            <meshBasicMaterial color="#facc15" />
          </mesh>
        </group>
      );
  }
}

export const CityResourceMarkers: React.FC<CityResourceMarkersProps> = ({
  resources,
  incidents,
  decisions,
  selectedIncidentId,
}) => {
  const showResources = useSimulationUiStore((s) => s.layers.resources);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  // Map incident coordinates for dispatch lines
  const incidentPosMap = useMemo(() => {
    const map = new Map<string, [number, number, number]>();
    for (const inc of incidents) {
      if (inc.lat != null && inc.lon != null) {
        map.set(inc.incident_id, projectGeoToScene(inc.lat, inc.lon, 0.1));
      } else {
        const center = getZoneCenterPos(inc.zone, 0.1);
        const h = hashString(inc.incident_id);
        const angle = ((h & 0xffff) / 0xffff) * Math.PI * 2;
        const dist = 0.5 + (((h >> 16) & 0xffff) / 0xffff) * 1.5;
        map.set(inc.incident_id, [center[0] + Math.cos(angle) * dist, 0.1, center[2] + Math.sin(angle) * dist]);
      }
    }
    return map;
  }, [incidents]);

  // Map assigned incident for each resource
  const assignmentMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of decisions) {
      for (const rid of d.assigned_resource_ids) {
        map.set(rid, d.incident_id);
      }
    }
    return map;
  }, [decisions]);

  const unitsWithPos = useMemo(() => {
    return resources.map((r, i) => {
      let pos: [number, number, number];
      if (r.lat != null && r.lon != null) {
        pos = projectGeoToScene(r.lat, r.lon, 0);
      } else {
        const center = getZoneCenterPos(r.zone, 0);
        const h = hashString(r.resource_id);
        const angle = (i / resources.length) * Math.PI * 2;
        const dist = 1.0 + ((h & 0xff) / 0xff) * 1.2;
        pos = [center[0] + Math.cos(angle) * dist, 0, center[2] + Math.sin(angle) * dist];
      }
      // pool status is the truth: a unit released by a resolve is not deployed even
      // though an old decision still names it
      const assignedIncidentId = deployedIncidentId(r, assignmentMap.get(r.resource_id));
      return { resource: r, pos, assignedIncidentId };
    });
  }, [resources, assignmentMap]);

  if (!showResources) return null;

  return (
    <group>
      {unitsWithPos.map(({ resource, pos, assignedIncidentId }) => {
        const isHovered = hoveredId === resource.resource_id;
        const isAssigned = isDeployed(resource);
        const targetPos = assignedIncidentId ? incidentPosMap.get(assignedIncidentId) : undefined;
        const isSelectedIncidentTarget = assignedIncidentId === selectedIncidentId && !!selectedIncidentId;

        return (
          <group key={resource.resource_id} position={pos}>
            {/* Interactive Collider */}
            <mesh
              position={[0, 0.3, 0]}
              onPointerOver={(e) => {
                e.stopPropagation();
                setHoveredId(resource.resource_id);
                document.body.style.cursor = 'pointer';
              }}
              onPointerOut={() => {
                setHoveredId(null);
                document.body.style.cursor = 'auto';
              }}
            >
              <boxGeometry args={[0.8, 0.7, 1.2]} />
              <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            </mesh>

            {/* 3D Model */}
            <ResourceUnitModel type={resource.type} />

            {/* Base platform glow */}
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
              <ringGeometry args={[0.3, 0.45, 16]} />
              <meshBasicMaterial
                color={isAssigned ? '#00f0ff' : '#10b981'}
                transparent
                opacity={isHovered ? 0.9 : isSelectedIncidentTarget ? 0.8 : 0.4}
                depthWrite={false}
              />
            </mesh>

            {/* Dispatched laser conduit connecting unit to incident beacon */}
            {targetPos && (
              <Line
                points={[
                  [0, 0.2, 0],
                  [targetPos[0] - pos[0], targetPos[1] - pos[1] + 0.5, targetPos[2] - pos[2]],
                ]}
                color={isSelectedIncidentTarget ? '#00f0ff' : '#0284c7'}
                lineWidth={isSelectedIncidentTarget ? 2.5 : 1.2}
                transparent
                opacity={isSelectedIncidentTarget ? 0.95 : 0.5}
                dashed
                dashScale={4}
              />
            )}

            {/* Hover Tooltip */}
            {isHovered && (
              <Html position={[0, 0.9, 0]} center distanceFactor={16}>
                <div className="hud-panel px-2.5 py-1.5 rounded-lg border border-cyan-400 shadow-xl text-left pointer-events-none whitespace-nowrap z-50">
                  <div className="flex items-center gap-1.5 mb-0.5">
                    {ICONS[resource.type]}
                    <span className="font-mono font-bold text-xs text-white">
                      {resource.resource_id}
                    </span>
                    <span
                      className={`text-[9px] font-mono font-bold px-1 py-0.2 rounded ${
                        resource.status === 'available'
                          ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/40'
                          : 'bg-cyan-950 text-cyan-300 border border-cyan-500/40'
                      }`}
                    >
                      {resource.status.toUpperCase()}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-slate-300">
                    Station: <strong className="capitalize">{resource.zone}</strong>
                    {assignedIncidentId && (
                      <span className="ml-1 text-cyan-300">
                        → Dispatched to {assignedIncidentId}
                      </span>
                    )}
                  </div>
                </div>
              </Html>
            )}
          </group>
        );
      })}
    </group>
  );
};
