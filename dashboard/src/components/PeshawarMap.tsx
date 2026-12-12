import { useMemo, type FC } from 'react';
import { MapContainer, Polygon, Polyline, Marker } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type {
  DecisionRecord,
  IncidentRecord,
  Resource,
  ResourceType,
  Zone,
} from '../types/api';
import { ZONE_GEO, PESHAWAR_CENTER, jitteredPosition } from '../data/peshawarZones';
import { latestDecisionByIncident } from '../lib/decisions';
import { incidentColor } from '../theme/colors';
import { PESHAWAR_ROADS } from '../data/peshawarRoads';
import { buildGraph, nearest, routeOnGraph, type Pt } from './ops/opsRouter';

interface PeshawarMapProps {
  incidents: IncidentRecord[];
  decisions: DecisionRecord[];
  resources: Resource[];
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  newIncidentIds?: string[];
}

const UNIT_COLORS: Record<string, string> = {
  available: '#78b9ff',
  assigned: '#69ece0',
  busy: '#f6c781',
  offline: '#9db3c8',
};

const UNIT_SHAPES: Record<ResourceType, string> = {
  ambulance: '▲',
  fire_truck: '■',
  police_unit: '●',
  flood_response_unit: '◆',
  traffic_management_unit: '▬',
};

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function incidentIcon(inc: IncidentRecord, decision: DecisionRecord | undefined, isNew: boolean, selected: boolean): L.DivIcon {
  const color = incidentColor(decision?.priority, decision?.state);
  const ring = selected
    ? 'box-shadow:0 0 0 3px rgba(120,185,255,.8), 0 0 12px rgba(120,185,255,.5);'
    : isNew
      ? 'box-shadow:0 0 0 2px rgba(34,211,238,.9), 0 0 14px rgba(34,211,238,.6);'
      : 'box-shadow:0 0 8px ' + color + '66;';
  const pulse = decision?.priority === 'CRITICAL' ? 'animation:jev-pulse 1.4s ease-in-out infinite;' : '';
  return L.divIcon({
    className: '',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    html: `<div class="jev-map-incident" title="${escapeHtml(inc.incident_id)}" style="width:18px;height:18px;border-radius:9999px;background:${color};border:2px solid #080f1c;${ring}${pulse}"></div>`,
  });
}

function unitIcon(res: Resource): L.DivIcon {
  const color = UNIT_COLORS[res.status] ?? '#94a3b8';
  const shape = UNIT_SHAPES[res.type] ?? '■';
  return L.divIcon({
    className: '',
    iconSize: [14, 14],
    iconAnchor: [7, 7],
    html: `<div title="${escapeHtml(res.resource_id)}" style="width:14px;height:14px;display:flex;align-items:center;justify-content:center;color:${color};font-size:11px;line-height:1;text-shadow:0 0 6px ${color};background:#0b0f19cc;border:1px solid ${color}55;border-radius:3px;">${shape}</div>`,
  });
}

const toRoad = ([lat, lon]: [number, number]): Pt => ({ x: (lon - 71.578) * 95, z: (34.008 - lat) * 95 });
const toMap = ({ x, z }: Pt): [number, number] => [34.008 - z / 95, 71.578 + x / 95];
const roadPositions = PESHAWAR_ROADS.map(({ pts }) => pts.map(([x, z]) => toMap({ x, z })));

function markerPos(
  zone: Zone,
  id: string,
  lat?: number | null,
  lon?: number | null,
  spread?: number,
): [number, number] {
  if (lat != null && lon != null) return [lat, lon];
  return jitteredPosition(zone, id, spread);
}

export const PeshawarMap: FC<PeshawarMapProps> = ({
  incidents,
  decisions,
  resources,
  selectedIncidentId,
  onSelectIncident,
  newIncidentIds,
}) => {
  const decisionByIncident = useMemo(() => latestDecisionByIncident(decisions), [decisions]);
  const routes = useMemo(() => {
    const graph = buildGraph();
    return resources.flatMap((unit) => {
      if (!unit.assigned_incident_id) return [];
      const incident = incidents.find(({ incident_id }) => incident_id === unit.assigned_incident_id);
      const decision = decisionByIncident.get(unit.assigned_incident_id);
      if (!incident || !decision?.assigned_resource_ids.includes(unit.resource_id)
          || ['HOLD_FOR_HUMAN', 'REJECTED_INPUT', 'CONTENTION_ESCALATION'].includes(decision.state)) return [];
      const from = nearest(graph, toRoad(markerPos(unit.zone, unit.resource_id, unit.lat, unit.lon, 0.006)));
      const to = nearest(graph, toRoad(markerPos(incident.zone, incident.incident_id, incident.lat, incident.lon)));
      const path = routeOnGraph(graph, from, to);
      return path && path.length > 1 ? [{ id: unit.resource_id, points: path.map(toMap) }] : [];
    });
  }, [decisionByIncident, incidents, resources]);

  const incidentByZone = useMemo(() => {
    const m = new Map<Zone, number>();
    for (const inc of incidents) m.set(inc.zone, (m.get(inc.zone) ?? 0) + 1);
    return m;
  }, [incidents]);

  const zoneFill = (zoneId: Zone): { color: string; fillColor: string; weight: number; fillOpacity: number } => {
    const count = incidentByZone.get(zoneId) ?? 0;
    const fillColor = count >= 3 ? '#7f1d1d' : count === 2 ? '#78350f' : count === 1 ? '#164e63' : '#1e293b';
    return { color: '#334155', fillColor, weight: 1.2, fillOpacity: 0.45 };
  };

  return (
    <MapContainer
      center={PESHAWAR_CENTER}
      zoom={12}
      minZoom={11}
      maxZoom={16}
      className="h-full w-full rounded-lg z-0"
      style={{ background: 'var(--app-bg)' }}
      attributionControl
      zoomControl
    >
      <Polyline
        positions={roadPositions}
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        pathOptions={{ color: '#436887', interactive: false, opacity: .8, weight: 1 }}
      />
      {ZONE_GEO.map((z) => (
        <Polygon key={z.id} positions={z.polygon} pathOptions={zoneFill(z.id)} />
      ))}
      {ZONE_GEO.map((z) => (
        <Marker
          key={`label-${z.id}`}
          position={z.centroid}
          interactive={false}
          icon={L.divIcon({
            className: '',
            iconSize: [120, 28],
            iconAnchor: [60, 14],
            html: `<div style="text-align:center;pointer-events:none;"><div style="font:600 10px 'Manrope',sans-serif;color:#94a3b8;text-shadow:0 1px 3px #000;letter-spacing:.05em;text-transform:uppercase;">${z.name}</div><div style="font:400 9px 'Manrope',sans-serif;color:#64748b;text-shadow:0 1px 3px #000;">${(incidentByZone.get(z.id) ?? 0)} inc</div></div>`,
          })}
        />
      ))}
      {routes.map((route) => (
        <Polyline
          key={route.id}
          positions={route.points}
          pathOptions={{ color: '#69ece0', weight: 3, interactive: false, opacity: 0.9 }}
        />
      ))}
      {resources.map((r) => (
        <Marker
          key={r.resource_id}
          position={markerPos(r.zone, r.resource_id, r.lat, r.lon, 0.006)}
          icon={unitIcon(r)}
          zIndexOffset={-100}
        />
      ))}
      {incidents.map((inc) => (
        <Marker
          key={inc.incident_id}
          position={markerPos(inc.zone, inc.incident_id, inc.lat, inc.lon)}
          icon={incidentIcon(
            inc,
            decisionByIncident.get(inc.incident_id),
            newIncidentIds?.includes(inc.incident_id) ?? false,
            inc.incident_id === selectedIncidentId,
          )}
          eventHandlers={{ click: () => onSelectIncident(inc.incident_id) }}
          zIndexOffset={100}
        />
      ))}
    </MapContainer>
  );
};
