import React, { useMemo } from 'react';
import { RoadSegment } from './RoadSegment';
import { StreetLamp } from './StreetLamp';
import { buildRoadNetwork, placeLamps } from '../../sim/roadNetwork';
import { useSimulationUiStore } from '../../stores/simulationUiStore';

export const CityRoadNetwork: React.FC = () => {
  // Road geometry is gated by the structural layers toggle (as before).
  const showRoads = useSimulationUiStore((s) => s.layers.buildings);

  const network = useMemo(() => buildRoadNetwork(), []);
  const lampPositions = useMemo(() => placeLamps(network), [network]);

  if (!showRoads) return null;

  return (
    <group>
      {/* Road surfaces + markings, one per graph edge */}
      {network.edges.map((edge) => (
        <RoadSegment key={edge.id} points={edge.polyline} />
      ))}

      {/* Street lamps along the network (visual only — no dynamic lights) */}
      {lampPositions.map((pos, i) => (
        <StreetLamp key={`lamp-${i}`} position={pos} />
      ))}
    </group>
  );
};
