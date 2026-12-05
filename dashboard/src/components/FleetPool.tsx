import type React from 'react';
import { useMemo } from 'react';
import { Flame, LifeBuoy, Shield, Siren, Truck, Wind } from 'lucide-react';
import type { Resource, ResourceType } from '../types/api';

interface FleetPoolProps {
  resources: Resource[];
  onSelectType?: (type: ResourceType | null) => void;
  selectedType?: ResourceType | null;
}

const RESOURCE_CONFIG: Record<ResourceType, { label: string; icon: React.ReactNode; tone: string }> = {
  ambulance: { label: 'Ambulance', icon: <LifeBuoy size={16} />, tone: 'rose' },
  fire_truck: { label: 'Fire Truck', icon: <Flame size={16} />, tone: 'orange' },
  police_unit: { label: 'Police Unit', icon: <Shield size={16} />, tone: 'blue' },
  flood_response_unit: { label: 'Flood Response Unit', icon: <Wind size={16} />, tone: 'cyan' },
  traffic_management_unit: { label: 'Traffic Management Unit', icon: <Truck size={16} />, tone: 'amber' },
};

type Counts = { total: number; available: number; assigned: number; busy: number; offline: number };

export const FleetPool: React.FC<FleetPoolProps> = ({ resources, onSelectType, selectedType }) => {
  const summary = useMemo(() => {
    const counts: Record<ResourceType, Counts> = {
      ambulance: { total: 0, available: 0, assigned: 0, busy: 0, offline: 0 },
      fire_truck: { total: 0, available: 0, assigned: 0, busy: 0, offline: 0 },
      police_unit: { total: 0, available: 0, assigned: 0, busy: 0, offline: 0 },
      flood_response_unit: { total: 0, available: 0, assigned: 0, busy: 0, offline: 0 },
      traffic_management_unit: { total: 0, available: 0, assigned: 0, busy: 0, offline: 0 },
    };
    for (const resource of resources) {
      const item = counts[resource.type];
      item.total += 1;
      if (resource.status === 'available') item.available += 1;
      else if (resource.status === 'assigned') item.assigned += 1;
      else if (resource.status === 'busy') item.busy += 1;
      else if (resource.status === 'offline') item.offline += 1;
    }
    return counts;
  }, [resources]);

  const totalUnits = resources.length;
  const availableUnits = resources.filter((resource) => resource.status === 'available').length;
  const deployedUnits = resources.filter((resource) => resource.status === 'assigned' || resource.status === 'busy').length;
  const availability = totalUnits ? Math.round((availableUnits / totalUnits) * 100) : 0;

  return (
    <section className="fleet-pool" aria-labelledby="fleet-pool-title">
      <div className="fleet-pool-header">
        <div className="fleet-pool-title"><span className="panel-icon cyan"><Siren size={17} /></span><div><h3 id="fleet-pool-title">Emergency Fleet Availability</h3><p>Live resource allocation by unit type</p></div></div>
        <div className="fleet-total"><strong>{availableUnits}/{totalUnits}</strong><span>available</span><i /><strong>{deployedUnits}</strong><span>deployed</span><i /><strong>{availability}%</strong><span>readiness</span></div>
      </div>
      <div className="fleet-grid">
        {(Object.entries(summary) as [ResourceType, Counts][]).map(([type, counts]) => {
          const config = RESOURCE_CONFIG[type];
          const deployed = counts.assigned + counts.busy;
          const utilization = counts.total ? Math.round((deployed / counts.total) * 100) : 0;
          const availabilityPercent = counts.total ? Math.round((counts.available / counts.total) * 100) : 0;
          const state = counts.total > 0 && (utilization === 100 || counts.offline === counts.total) ? 'critical' : deployed > 0 || counts.offline > 0 ? 'partial' : 'ready';
          const selected = selectedType === type;
          return (
            <button
              type="button"
              key={type}
              disabled={!onSelectType}
              onClick={() => onSelectType?.(selected ? null : type)}
              aria-pressed={selected}
              className={`fleet-card tone-${config.tone} state-${state} ${selected ? 'selected' : ''}`}
            >
              <div className="fleet-card-top"><span className="fleet-unit-icon">{config.icon}</span><strong>{config.label}</strong><span className="fleet-total-units">{counts.total}</span></div>
              <div className="fleet-counts"><span><b>{counts.available}</b> available</span><span><b>{deployed}</b> deployed</span></div>
              <div className="fleet-meter" role="img" aria-label={`${utilization}% deployed`}><span style={{ width: `${utilization}%` }} /></div>
              <div className="fleet-card-bottom"><span>{availabilityPercent}% availability</span>{counts.offline > 0 && <span className="fleet-offline">{counts.offline} offline</span>}</div>
            </button>
          );
        })}
      </div>
    </section>
  );
};
