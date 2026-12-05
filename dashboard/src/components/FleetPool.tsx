import React, { useMemo } from 'react';
import {
  Flame,
  LifeBuoy,
  Shield,
  Siren,
  Truck,
  Wind,
} from 'lucide-react';
import type { Resource, ResourceType } from '../types/api';

interface FleetPoolProps {
  resources: Resource[];
  onSelectType?: (type: ResourceType | null) => void;
  selectedType?: ResourceType | null;
}

const RESOURCE_CONFIG: Record<
  ResourceType,
  { label: string; icon: React.ReactNode; color: string; border: string; bg: string }
> = {
  ambulance: {
    label: 'Ambulance',
    icon: <LifeBuoy className="w-3.5 h-3.5 text-rose-400" />,
    color: 'text-rose-400',
    border: 'border-rose-500/30',
    bg: 'bg-rose-950/40',
  },
  fire_truck: {
    label: 'Fire Truck',
    icon: <Flame className="w-3.5 h-3.5 text-orange-400" />,
    color: 'text-orange-400',
    border: 'border-orange-500/30',
    bg: 'bg-orange-950/40',
  },
  police_unit: {
    label: 'Police Unit',
    icon: <Shield className="w-3.5 h-3.5 text-blue-400" />,
    color: 'text-blue-400',
    border: 'border-blue-500/30',
    bg: 'bg-blue-950/40',
  },
  flood_response_unit: {
    label: 'Flood Unit',
    icon: <Wind className="w-3.5 h-3.5 text-cyan-400" />,
    color: 'text-cyan-400',
    border: 'border-cyan-500/30',
    bg: 'bg-cyan-950/40',
  },
  traffic_management_unit: {
    label: 'Traffic Unit',
    icon: <Truck className="w-3.5 h-3.5 text-yellow-400" />,
    color: 'text-yellow-400',
    border: 'border-yellow-500/30',
    bg: 'bg-yellow-950/40',
  },
};

export const FleetPool: React.FC<FleetPoolProps> = ({
  resources,
  onSelectType,
  selectedType,
}) => {
  const summary = useMemo(() => {
    const s: Record<ResourceType, { total: number; available: number; assigned: number; busy: number }> = {
      ambulance: { total: 0, available: 0, assigned: 0, busy: 0 },
      fire_truck: { total: 0, available: 0, assigned: 0, busy: 0 },
      police_unit: { total: 0, available: 0, assigned: 0, busy: 0 },
      flood_response_unit: { total: 0, available: 0, assigned: 0, busy: 0 },
      traffic_management_unit: { total: 0, available: 0, assigned: 0, busy: 0 },
    };

    for (const r of resources) {
      if (s[r.type]) {
        s[r.type].total += 1;
        if (r.status === 'available') s[r.type].available += 1;
        else if (r.status === 'assigned') s[r.type].assigned += 1;
        else if (r.status === 'busy') s[r.type].busy += 1;
      }
    }
    return s;
  }, [resources]);

  const totalUnits = resources.length;
  const availableUnits = resources.filter((r) => r.status === 'available').length;
  const dispatchedUnits = totalUnits - availableUnits;
  const overallAvailability = totalUnits > 0 ? (availableUnits / totalUnits) * 100 : 0;

  return (
    <div className="hud-panel rounded-xl p-3 border border-cyan-500/20">
      {/* Title bar */}
      <div className="flex items-center justify-between mb-2 pb-2 border-b border-cyan-500/10">
        <div className="flex items-center gap-2">
          <Siren className="w-4 h-4 text-cyan-400" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
            Fleet Resource Deployment Pool
          </h3>
          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-950/80 text-cyan-300 border border-cyan-800/40">
            {availableUnits} / {totalUnits} READY
          </span>
        </div>
        <div className="text-[10px] font-mono text-slate-400 flex items-center gap-3">
          <span>Dispatched: <strong className="text-slate-200">{dispatchedUnits}</strong></span>
          <span>Avail: <strong className="text-emerald-300">{Math.round(overallAvailability)}%</strong></span>
        </div>
      </div>

      {/* Grid of unit cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {(Object.entries(summary) as [ResourceType, { total: number; available: number; assigned: number; busy: number }][]).map(
          ([type, counts]) => {
            const cfg = RESOURCE_CONFIG[type];
            const inUse = counts.total - counts.available;
            const pct = counts.total > 0 ? (counts.available / counts.total) * 100 : 0;
            const isExhausted = counts.available === 0 && counts.total > 0;
            const isSelected = selectedType === type;

            return (
              <div
                key={type}
                onClick={() => onSelectType?.(isSelected ? null : type)}
                className={`p-2.5 rounded-lg border transition-all cursor-pointer relative overflow-hidden ${
                  isSelected
                    ? 'border-cyan-400 bg-cyan-950/50 shadow-[0_0_12px_rgba(6,182,212,0.2)]'
                    : isExhausted
                      ? 'border-rose-500/40 bg-rose-950/30'
                      : 'border-slate-800 bg-slate-950/70 hover:border-slate-700'
                }`}
              >
                {/* Header: icon, label, count badge */}
                <div className="flex items-center justify-between gap-1 mb-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {cfg.icon}
                    <span className="text-xs font-semibold text-slate-200 truncate">
                      {cfg.label}
                    </span>
                  </div>
                  <span
                    className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                      counts.available > 0
                        ? 'bg-emerald-950 text-emerald-300 border border-emerald-800/40'
                        : 'bg-rose-950 text-rose-300 border border-rose-800/40 animate-pulse'
                    }`}
                  >
                    {counts.available}/{counts.total}
                  </span>
                </div>

                {/* Tactical Mini Progress Bar */}
                <div className="w-full bg-slate-900 h-1.5 rounded-full overflow-hidden mt-1 border border-slate-800">
                  <div
                    className={`h-full transition-all duration-500 ${
                      pct > 50
                        ? 'bg-gradient-to-r from-emerald-500 to-cyan-400'
                        : pct > 20
                          ? 'bg-gradient-to-r from-amber-500 to-yellow-400'
                          : 'bg-gradient-to-r from-rose-600 to-rose-400'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                {/* Footer breakdown */}
                <div className="flex items-center justify-between text-[9px] font-mono text-slate-500 mt-1.5">
                  <span>In Use: {inUse}</span>
                  {counts.assigned > 0 && (
                    <span className="text-cyan-400">({counts.assigned} disp)</span>
                  )}
                </div>
              </div>
            );
          }
        )}
      </div>
    </div>
  );
};
