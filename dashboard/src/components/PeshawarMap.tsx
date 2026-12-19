import React, { useEffect, useMemo, useState } from 'react';
import { MapContainer, TileLayer, Polygon, Polyline, Marker, Tooltip, useMap } from 'react-leaflet';
import { api, type RoutePreview } from '../services/api';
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

interface PeshawarMapProps {
  incidents: IncidentRecord[];
  decisions: DecisionRecord[];
  resources: Resource[];
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  newIncidentIds?: string[];
}

const UNIT_COLORS: Record<string, string> = {
  available: '#34d399',
  assigned: '#22d3ee',
  busy: '#fbbf24',
  offline: '#64748b',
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
    ? 'box-shadow:0 0 0 3px rgba(99,102,241,.8), 0 0 12px rgba(99,102,241,.5);'
    : isNew
      ? 'box-shadow:0 0 0 2px rgba(34,211,238,.9), 0 0 14px rgba(34,211,238,.6);'
      : 'box-shadow:0 0 8px ' + color + '66;';
  const pulse = decision?.priority === 'CRITICAL' ? 'animation:jev-pulse 1.4s ease-in-out infinite;' : '';
  return L.divIcon({
    className: '',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    html: `<div title="${escapeHtml(inc.incident_id)}" style="width:18px;height:18px;border-radius:9999px;background:${color};border:2px solid #0b0f19;${ring}${pulse}"></div>`,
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

// Fit only on an explicit user request, so polling never resets manual zoom.
// The dispatch queue and view switch can resize the map without resizing the window.
function MapSizeObserver() {
  const map = useMap();
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (map.getContainer().clientWidth) map.invalidateSize({ animate: false });
    });
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  return null;
}

function FitRouteButton({ routes }: { routes: RoutePreview[] }) {
  const map = useMap();
  const fit = () => {
    const points = routes.flatMap(route => (route.geometry?.coordinates ?? []).map(([lon, lat]): [number, number] => [lat, lon]));
    if (points.length) map.fitBounds(L.latLngBounds(points), { padding: [35, 35], maxZoom: 15 });
  };
  return routes.length ? <button type="button" onClick={fit} style={{ position: 'absolute', top: 10, right: 10, zIndex: 500, background: '#0b0f19', color: '#e2e8f0', border: '1px solid #64748b', borderRadius: 6, padding: '6px 10px' }}>Fit routes on map</button> : null;
}

export const PeshawarMap: React.FC<PeshawarMapProps> = ({
  incidents,
  decisions,
  resources,
  selectedIncidentId,
  onSelectIncident,
  newIncidentIds,
}) => {
  const selected = incidents.find(i => i.incident_id === selectedIncidentId && i.lifecycle !== 'resolved');
  const assigned = selected ? resources.filter(r =>
    selected.assigned_resource_ids.includes(r.resource_id) &&
    r.assigned_incident_id === selected.incident_id &&
    (r.status === 'assigned' || r.status === 'busy')
  ).sort((a, b) => a.resource_id.localeCompare(b.resource_id)) : [];
  const routeKey = JSON.stringify({
    incident: selected ? [selected.incident_id, selected.lat, selected.lon, selected.zone] : null,
    units: assigned.map(r => [r.resource_id, r.lat, r.lon, r.zone]),
  });
  const [routeState, setRouteState] = useState<{ key: string; routes: RoutePreview[]; errors: string[] } | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const selection = JSON.parse(routeKey) as { incident: [string, ...unknown[]] | null; units: [string, ...unknown[]][] };
    if (!selection.incident || !selection.units.length) return;
    const incidentId = selection.incident[0];
    const controller = new AbortController();
    let disposed = false;
    const timer = window.setTimeout(() => controller.abort(), 10_000);
    void Promise.allSettled(selection.units.map(([id]) => api.getIncidentRoute(incidentId, id, controller.signal)))
      .then(results => {
        if (disposed) return;
        const routes: RoutePreview[] = [];
        const errors: string[] = [];
        results.forEach((r, i) => {
          const id = selection.units[i][0];
          if (r.status === 'fulfilled' && r.value.incident_id === incidentId && r.value.resource_id === id) {
            routes.push(r.value);
          } else {
            errors.push(`${id}: route request failed`);
          }
        });
        setRouteState({ key: routeKey, routes, errors });
      }).finally(() => window.clearTimeout(timer));
    return () => { disposed = true; controller.abort(); window.clearTimeout(timer); };
  }, [routeKey, retry]);

  const current = routeState?.key === routeKey ? routeState : null;
  const visibleRoutes = current?.routes.filter(r => r.status === 'ok' && r.geometry) ?? [];

  const incidentByZone = useMemo(() => {
    const m = new Map<Zone, number>();
    for (const inc of incidents) m.set(inc.zone, (m.get(inc.zone) ?? 0) + 1);
    return m;
  }, [incidents]);

  const decisionByIncident = useMemo(() => latestDecisionByIncident(decisions), [decisions]);

  const zoneFill = (zoneId: Zone): { color: string; fillColor: string; weight: number; fillOpacity: number } => {
    const count = incidentByZone.get(zoneId) ?? 0;
    const fillColor = count >= 3 ? '#7f1d1d' : count === 2 ? '#78350f' : count === 1 ? '#164e63' : '#1e293b';
    return { color: '#334155', fillColor, weight: 1.2, fillOpacity: 0.45 };
  };

  return (
    <div style={{ position: 'relative', height: '100%', width: '100%' }}>
    <MapContainer
      center={PESHAWAR_CENTER}
      zoom={12}
      minZoom={11}
      maxZoom={16}
      className="h-full w-full rounded-lg z-0"
      style={{ background: '#0b0f19' }}
      attributionControl
      zoomControl
    >
      <MapSizeObserver />
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        maxZoom={19}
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
      <FitRouteButton routes={visibleRoutes} />
      {visibleRoutes.map(route => (
        <Polyline
          key={route.resource_id}
          positions={route.geometry!.coordinates.map(([lon, lat]): [number, number] => [lat, lon])}
          pathOptions={{ color: '#22d3ee', weight: 6, opacity: 0.95 }}
        >
          <Tooltip sticky>{route.resource_id} · {((route.distance_m ?? 0) / 1000).toFixed(2)} km · {((route.duration_s ?? 0) / 60).toFixed(1)} estimated min</Tooltip>
        </Polyline>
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
    <div role="status" aria-live="polite" style={{ position: 'absolute', bottom: 30, right: 8, zIndex: 500, maxWidth: 'min(320px, 75%)', padding: 10, borderRadius: 8, background: '#0b0f19ee', color: '#e2e8f0', fontSize: 12 }}>
      <strong>Fastest estimated road routes</strong>
      {!selected ? <div>Select an active incident to see its assigned routes.</div> : !assigned.length ? <div>No assigned units yet. Check the decision or human-review status.</div> : !current ? <div>Loading road routes…</div> : <>
        {current.routes.map(r => <div key={r.resource_id}>
          {r.resource_id}: {r.status === 'ok'
            ? `${((r.distance_m ?? 0) / 1000).toFixed(2)} km · ${((r.duration_s ?? 0) / 60).toFixed(1)} estimated min · ${r.position_source === 'simulation' ? 'simulated positions' : 'station / report positions'}`
            : r.reason ?? 'Route unavailable'}
        </div>)}
        {current.errors.map(error => <div key={error}>{error}</div>)}
        <div>Best estimated driving time per assigned unit among provider-returned routes. Not live traffic or vehicle GPS.</div>
        <button type="button" onClick={() => { setRouteState(null); setRetry(n => n + 1); }}>Refresh routes</button>
      </>}
    </div>
    </div>
  );
};
