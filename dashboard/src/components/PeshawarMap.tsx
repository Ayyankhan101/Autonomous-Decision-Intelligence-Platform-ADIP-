import React, { useEffect, useMemo, useState } from 'react';
import { MapContainer, TileLayer, Polygon, Polyline, Marker, Tooltip, useMap, ZoomControl, ScaleControl } from 'react-leaflet';
import { api, type RoutePreview } from '../services/api';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type {
  DecisionRecord,
  IncidentRecord,
  Resource,
  Zone,
} from '../types/api';
import { ZONE_GEO, PESHAWAR_CENTER, jitteredPosition } from '../data/peshawarZones';
import { latestDecisionByIncident } from '../lib/decisions';
import { incidentColor } from '../theme/colors';
import { Layers, LocateFixed } from 'lucide-react';
import { type OpsSnapshot, projectLL, unprojectXZ } from './ops/opsData';
import { routeAlongRoads } from './ops/opsRouter';

const DispatchScene = React.lazy(() => import('./ops/DispatchScene'));

class MapBoundary extends React.Component<{ children: React.ReactNode; onFailure: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onFailure(); }
  render() { return this.state.failed ? null : this.props.children; }
}

interface PeshawarMapProps {
  snapshot?: OpsSnapshot;
  active?: boolean;
  incidents: IncidentRecord[];
  decisions: DecisionRecord[];
  resources: Resource[];
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  newIncidentIds?: string[];
  simulation?: boolean;
}

// Keep marker elements stable across polling so the selected halo doesn't restart.
const incidentIcons = new Map<string, L.DivIcon>();
function incidentIcon(decision: DecisionRecord | undefined, selected: boolean, isNew: boolean) {
  const exceptional = decision && decision.state !== 'AUTO_APPROVED';
  const color = exceptional || !decision?.priority
    ? incidentColor(decision?.priority, decision?.state)
    : { CRITICAL: '#dc3545', HIGH: '#ed8b16', MEDIUM: '#1763eb', LOW: '#4484ce' }[decision.priority];
  const size = selected ? 36 : 27;
  const key = `${color}-${size}-${isNew}-${!!exceptional}`;
  const cached = incidentIcons.get(key);
  if (cached) return cached;
  const icon = L.divIcon({
    className: 'dispatch-pin',
    iconSize: [size, size], iconAnchor: [size / 2, size / 2],
    html: `<div class="map-arrow ${selected ? 'is-selected' : isNew ? 'is-new' : ''}" style="background:${color}">
      ${exceptional ? '<b class="map-warning">!</b>' : ''}
      <svg viewBox="0 0 24 24" width="75%" height="75%" aria-hidden="true"><path d="M4 3 21 12 4 21 8 12Z" fill="white"/></svg>
    </div>`,
  });
  incidentIcons.set(key, icon);
  return icon;
}

function unitIcon(res: Resource) {
  const color = { available: '#64748b', assigned: '#1261dc', busy: '#e98b13', offline: '#939cad' }[res.status];
  return L.divIcon({
    className: 'dispatch-pin', iconSize: [25, 25], iconAnchor: [12, 12],
    html: `<div class="map-arrow" style="background:${color}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="white" stroke-width="2" aria-hidden="true"><path d="M3 17V6h11v11M14 10h4l3 4v3H3"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/></svg></div>`,
  });
}

// City Ops uses a local street graph for illustrations. Never supply its paths as provider data.
function illustration(unit: Resource, incident: IncidentRecord): [number, number][] {
  const start = markerPos(unit.zone, unit.resource_id, unit.lat, unit.lon, 0.006);
  const end = markerPos(incident.zone, incident.incident_id, incident.lat, incident.lon);
  const [x, z] = projectLL(...start);
  const [tx, tz] = projectLL(...end);
  const path = routeAlongRoads({ x, z }, { x: tx, z: tz });
  if (!path || path.length < 3) return [];
  return path.map((point, i) => i === 0 ? start : i === path.length - 1 ? end :
    unprojectXZ(point.x, point.z));
}

function RecenterMap() {
  const map = useMap();
  return <button className="map-recenter" type="button" aria-label="Center on Peshawar"
    onClick={() => map.setView(PESHAWAR_CENTER, 12, { animate: !matchMedia('(prefers-reduced-motion: reduce)').matches })}>
    <LocateFixed size={17} />
  </button>;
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
  return routes.length ? <button type="button" onClick={fit} style={{ position: 'absolute', top: 62, right: 14, zIndex: 500, background: '#0b0f19', color: '#e2e8f0', border: '1px solid #64748b', borderRadius: 6, padding: '6px 10px' }}>Fit routes on map</button> : null;
}

export const PeshawarMap: React.FC<PeshawarMapProps> = ({
  incidents,
  decisions,
  resources,
  selectedIncidentId,
  onSelectIncident,
  newIncidentIds,
  snapshot, active, simulation = false,
}) => {
  const [three, setThree] = useState(() => !!snapshot && new URLSearchParams(location.search).get('map') !== '2d');
  const [failed, setFailed] = useState(false);
  const fallback = React.useCallback(() => { setFailed(true); setThree(false); }, []);
  const selected = incidents.find(i => i.incident_id === selectedIncidentId && i.lifecycle !== 'resolved');
  const assigned = selected ? resources.filter(r =>
    selected.assigned_resource_ids.includes(r.resource_id) &&
    r.assigned_incident_id === selected.incident_id &&
    (r.status === 'assigned' || r.status === 'busy')
  ).sort((a, b) => a.resource_id.localeCompare(b.resource_id)) : [];
  const routeKey = JSON.stringify({
    simulation,
    incident: selected ? [selected.incident_id, selected.lat, selected.lon, selected.zone] : null,
    units: assigned.map(r => [r.resource_id, r.lat, r.lon, r.zone]),
  });
  const [routeState, setRouteState] = useState<{ key: string; routes: RoutePreview[]; errors: string[] } | null>(null);
  const [showZones, setShowZones] = useState(false);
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

  const samplePaths = !three && simulation && current && !visibleRoutes.length && selected
    ? assigned.map(unit => ({ id: unit.resource_id, path: illustration(unit, selected) })).filter(item => item.path.length > 0) : [];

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
    {snapshot && <button type="button" className="zone-toggle map-mode" onClick={() => {
      const url = new URL(location.href);
      url.searchParams.set('map', three ? '2d' : '3d');
      history.replaceState(history.state, '', url);
      setFailed(false);
      setThree(!three);
    }}>{three ? '2D map' : '3D map'}</button>}
    {failed && <span className="scene-note" role="status">3D unavailable · showing 2D</span>}
    {three && snapshot ? active && <MapBoundary onFailure={fallback}>
      <React.Suspense fallback={<span role="status">Loading 3D map…</span>}>
        <DispatchScene snapshot={snapshot} selectedId={selected?.incident_id} onSelect={onSelectIncident} onFailure={fallback} />
      </React.Suspense>
    </MapBoundary> : <>
    <MapContainer
      center={PESHAWAR_CENTER}
      zoom={12}
      minZoom={11}
      maxZoom={16}
      className="h-full w-full rounded-lg z-0"
      style={{ background: '#0b0f19' }}
      attributionControl
      zoomControl={false}
    >
      <MapSizeObserver />
      <ZoomControl position="bottomright" />
      <ScaleControl imperial={false} />
      <RecenterMap />
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        maxZoom={19}
      />
      {showZones && ZONE_GEO.map((z) => (
        <Polygon key={z.id} positions={z.polygon} pathOptions={zoneFill(z.id)} />
      ))}
      {showZones && ZONE_GEO.map((z) => (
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
      {samplePaths.map(({ id, path }) => <React.Fragment key={id}>
        <Polyline positions={path} className="simulated-route"
          pathOptions={{ color: '#2061ed', weight: 5, opacity: .92 }}>
          <Tooltip sticky>Simulated path · no road provider</Tooltip>
        </Polyline>
        <Polyline positions={path} className="route-flow" interactive={false} pathOptions={{ color: '#fff', opacity: .8, weight: 2, dashArray: '3 15' }} />
      </React.Fragment>)}
      {visibleRoutes.map(route => (
        <Polyline
          className="response-route" key={route.resource_id}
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
          title={r.resource_id}
          alt={r.resource_id}
          eventHandlers={{ click: () => { if (r.assigned_incident_id) onSelectIncident(r.assigned_incident_id); } }}
          zIndexOffset={-100}
        />
      ))}
      {incidents.map(inc => {
        const decision = decisionByIncident.get(inc.incident_id);
        const selectedPin = inc.incident_id === selectedIncidentId;
        const status = decision?.state.replaceAll('_', ' ') ?? 'No decision';
        const label = `${inc.incident_id} · ${decision?.priority ?? 'Unrated'} · ${status}`;
        return <Marker
          key={label}
          position={markerPos(inc.zone, inc.incident_id, inc.lat, inc.lon)}
          title={label}
          alt={label}
          icon={incidentIcon(decision, selectedPin, newIncidentIds?.includes(inc.incident_id) ?? false)}
          eventHandlers={{ click: () => onSelectIncident(inc.incident_id) }}
          zIndexOffset={selectedPin ? 1000 : 100}
        >
          {selectedPin && <Tooltip permanent direction="top" offset={[0, -16]} className="incident-tooltip">
            {inc.incident_id} · {decision && decision.state !== 'AUTO_APPROVED' ? status : inc.incident_type.replaceAll('_', ' ')}
          </Tooltip>}
        </Marker>;
      })}
    </MapContainer>
    <button type="button" className="zone-toggle" aria-pressed={showZones} onClick={() => setShowZones(!showZones)}>
      <Layers size={15} />{showZones ? 'Hide zones' : 'Show zones'}
    </button>
    </>}
    <details className="road-summary" key={routeKey} open={visibleRoutes.length > 0}>
      <summary>{samplePaths.length ? 'Simulated path · no road provider' : visibleRoutes.length ? 'Road routes' : 'Route information'}</summary>
    <div role="status" aria-live="polite">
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
    </details>
    </div>
  );
};
