import React, { useEffect, useMemo, useState } from 'react';
import { MapContainer, TileLayer, Polygon, Polyline, Marker, Tooltip, CircleMarker, useMapEvents, useMap } from 'react-leaflet';
import {useTravel,type Journey} from './ops/journeys'
import {useOpsStore} from './ops/opsStore'
import {unproject, INCIDENT_TYPE_LABEL, RESOURCE_TYPE_LABEL} from './ops/opsData'
export type MapPoint={zone:Zone;lat:number;lon:number}

import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '../lib/leafletGuard';
import type {
  DecisionRecord,
  IncidentRecord,
  Resource,
  ResourceType,
  Zone,
} from '../types/api';
import { ZONE_GEO, PESHAWAR_CENTER, jitteredPosition } from '../data/peshawarZones';
import { latestDecisionByIncident } from '../lib/decisions';
import { UNIT_COLORS, incidentMark } from '../theme/colors';

interface PeshawarMapProps {
  frameRoute?:boolean;
  live?:boolean;
  point?:MapPoint|null;
  onPick?:(point:MapPoint)=>void;
  /** The caller asks for a place. The button of the map can also start this by itself. */
  placing?:boolean;
  onCancelPlacing?:()=>void;
  incidents: IncidentRecord[];
  decisions: DecisionRecord[];
  resources: Resource[];
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  newIncidentIds?: string[];
}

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
  const mark = inc.lifecycle==='resolved'?undefined:incidentMark(decision?.priority, decision?.state);
  const color = inc.lifecycle==='resolved'?'#64748b':mark?.color??'#94a3b8';
  const ring = selected
    ? 'box-shadow:0 0 0 3px rgba(99,102,241,.8), 0 0 12px rgba(99,102,241,.5);'
    : isNew
      ? 'box-shadow:0 0 0 2px rgba(34,211,238,.9), 0 0 14px rgba(34,211,238,.6);'
      : 'box-shadow:0 0 8px ' + color + '66;';
  const pulse = inc.lifecycle!=='resolved' && decision?.priority === 'CRITICAL' ? 'animation:jev-pulse 1.4s ease-in-out infinite;' : '';
  return L.divIcon({
    className: '',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    html: `<div title="${escapeHtml(inc.incident_id)}" style="width:22px;height:22px;display:flex;align-items:center;justify-content:center;border-radius:9999px;background:${color};color:#0b0f19;font:800 12px/1 'Manrope',sans-serif;border:2px solid #0b0f19;${ring}${pulse}">${mark?.letter??''}</div>`,
  });
}

/** Says the letter of a marker in words, for a map that is shown without the legend. */
function signText(inc: IncidentRecord, decision?: DecisionRecord): string {
  if (inc.lifecycle === 'resolved') return 'Closed';
  if (!decision) return 'No decision yet';
  const priority = `${incidentMark(decision.priority)?.label} priority`;
  return decision.state === 'AUTO_APPROVED' ? priority : `${incidentMark(decision.priority, decision.state)?.label}, ${priority}`;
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

// Frame a new Presenter assignment once, leaving manual zoom alone on later polls.
function FrameRoute({journey,incident}:{journey?:Journey;incident?:IncidentRecord}){
 const map=useMap()
 const key=journey?.track?journey.decision+':'+journey.id+':'+(journey.reason==='returning'?'return':'outbound'):incident?.incident_id??null
 const last=React.useRef<string|null>(null)
 useEffect(()=>{
   if(key&&key!==last.current){
     if(journey?.track) map.fitBounds(L.latLngBounds(journey.track.path.map(unproject)),{padding:[48,48],maxZoom:16,animate:false})
     else if(incident)map.setView(markerPos(incident.zone,incident.incident_id,incident.lat,incident.lon),15,{animate:false})
   }
   last.current=key
 },[key,map,journey,incident])
 return null
}

function FitRouteButton({ routes }: { routes: Journey[] }) {
  const map = useMap();
  const fit = () => {
    const points = routes.flatMap(route => route.track?.path.map(unproject) ?? []);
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
  newIncidentIds,live,point,onPick,placing=false,onCancelPlacing,frameRoute
}) => {
 const travel=useTravel()
 const [zones,setZones]=useState(true)
 const [routes,setRoutes]=useState(true)
 const [fleet,setFleet]=useState('all')
 const [ownPicking,setPicking]=useState(false)
 const picking=placing||ownPicking
 const [error,setError]=useState('')
 const selection=useOpsStore(s=>s.selection)
 const located=(r:Resource|IncidentRecord)=>!live || (r.lat!=null && r.lon!=null)
 const visibleRoutes=[...(travel?.journeys.values()??[])].filter(r=>routes && r.track && (fleet==='all'||resources.some(u=>u.resource_id===r.id&&u.type===fleet)))
 const [zoom,setZoom]=useState(12)
 const groups=new Map<string,IncidentRecord[]>()
 for(const i of incidents.filter(located)){
 const [lat,lon]=markerPos(i.zone,i.incident_id,i.lat,i.lon)
 const cell=2**zoom/32
 const key=zoom>=15||selectedIncidentId===i.incident_id?i.incident_id:Math.round(lat*cell)+'/'+Math.round(lon*cell)
 groups.set(key,[...(groups.get(key)??[]),i])
 }
 const pick=(lat:number,lon:number)=>{
 const zone=ZONE_GEO.find(z=>z.polygon.reduce((inside,[y,x],n,a)=>{
 const [yy,xx]=a[(n+1)%a.length]
 return (y>lat)!==(yy>lat) && lon<(xx-x)*(lat-y)/(yy-y)+x?!inside:inside
 },false))
 if(!zone){setError('Choose a point inside an operational zone.');return}
 setPicking(false);setError('');onPick?.({zone:zone.id,lat,lon})
 }
  const incidentByZone = useMemo(() => {
    const m = new Map<Zone, number>();
    for (const inc of incidents) if(inc.lifecycle!=='resolved')m.set(inc.zone, (m.get(inc.zone) ?? 0) + 1);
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
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        maxZoom={19}
      />
      {zones && ZONE_GEO.map((z) => (
        <Polygon key={z.id} positions={z.polygon} pathOptions={zoneFill(z.id)} />
      ))}
      {zones && ZONE_GEO.map((z) => (
        <Marker
          key={`label-${z.id}`}
          position={z.centroid}
          interactive={false}
          icon={L.divIcon({
            className: '',
            iconSize: [140, 32],
            iconAnchor: [70, 16],
            html: `<div style="text-align:center;pointer-events:none;color:#cbd5e1;text-shadow:0 1px 3px #000;"><div style="font:600 12px 'Manrope',sans-serif;">${z.name}</div><div style="font:400 12px 'Manrope',sans-serif;">${incidentByZone.has(z.id) ? `${incidentByZone.get(z.id)} open` : ''}</div></div>`,
          })}
        />
      ))}
      <MapEvents onZoom={setZoom} pick={picking?pick:null} selected={incidents.find(i=>i.incident_id===selectedIncidentId && located(i))}/>
      {point && <CircleMarker center={[point.lat,point.lon]} radius={8} pathOptions={{color:'#6366f1',fillOpacity:1}}/>}
      <FitRouteButton routes={visibleRoutes} />
      {frameRoute && <FrameRoute
        journey={visibleRoutes.find(j=>j.id===(selection?.kind==='resource'?selection.id:null))??visibleRoutes.find(j=>j.incident===selectedIncidentId)}
        incident={incidents.find(item=>item.incident_id===selectedIncidentId && located(item))}
      />}
      {visibleRoutes.map(r=> <React.Fragment key={r.id}>
        <Polyline positions={r.track!.path.map(unproject)} pathOptions={{color:r.incident===selectedIncidentId?'#0891b2':'#64748b',weight:r.incident===selectedIncidentId?5:3,dashArray:r.source==='Street sketch'?'6 5':undefined}}>
         <Tooltip sticky>{r.id} · {r.source} · estimated path</Tooltip>
        </Polyline>
        <CircleMarker center={unproject(r.track!.path[0])} radius={4}><Tooltip>{r.id} · route origin</Tooltip></CircleMarker>
      </React.Fragment>)}
      {resources.filter(r=>located(r)&&(fleet==='all'||r.type===fleet)).map(r=>{
        const pos=travel?.journeys.get(r.resource_id)?.point
        return <Marker key={r.resource_id} position={pos?unproject(pos):markerPos(r.zone,r.resource_id,r.lat,r.lon,.006)} icon={unitIcon(r)}
          eventHandlers={{click:()=>useOpsStore.getState().select({kind:'resource',id:r.resource_id})}}
          zIndexOffset={selection?.id===r.resource_id?250:-100}>
          <Tooltip permanent={selection?.id===r.resource_id} key={String(selection?.id===r.resource_id)}>{r.resource_id} · {RESOURCE_TYPE_LABEL[r.type]} · {r.status} {travel?.execution?.enabled?'· simulated location':pos?'· estimated':''}</Tooltip>
        </Marker>})}
      {[...groups.entries()].map(([key,items])=>{
        const inc=items[0]
        if(items.length>1)return <Cluster key={key} items={items}/>
        return (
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
          zIndexOffset={inc.incident_id===selectedIncidentId?200:100}
        ><Tooltip>{inc.incident_id} · {INCIDENT_TYPE_LABEL[inc.incident_type]} · {signText(inc,decisionByIncident.get(inc.incident_id))}</Tooltip></Marker>
      )})}
    </MapContainer>
    <div className="map-options twin-inline">
      <details><summary>Layers</summary><div>
       <label><input type="checkbox" checked={zones} onChange={()=>setZones(!zones)}/> Zones</label>
       <label><input type="checkbox" checked={routes} onChange={()=>setRoutes(!routes)}/> Routes</label>
       <select aria-label="Fleet filter" value={fleet} onChange={e=>setFleet(e.target.value)}><option value="all">All units</option><option value="none">Hide units</option>{Object.entries(RESOURCE_TYPE_LABEL).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select>
      </div></details>
      {onPick && <button aria-pressed={picking} onClick={()=>{setPicking(!picking);setZones(true);setError('');if(placing)onCancelPlacing?.()}}>{picking?'Cancel placement':'Place incident'}</button>}
      {picking && <span role="status">{error||'Choose a point in a zone'}</span>}
    </div>
    </div>
  );
};

function Cluster({items}:{items:IncidentRecord[]}){
 const map=useMap()
 const i=items[0],position=markerPos(i.zone,i.incident_id,i.lat,i.lon)
 return <Marker position={position} icon={L.divIcon({className:'map-group',iconSize:[30,30],html:String(items.length)})} eventHandlers={{click:()=>map.setView(position,Math.min(16,map.getZoom()+2))}}><Tooltip>{items.length} incidents · Zoom in</Tooltip></Marker>
}
function MapEvents({onZoom,pick,selected}:{onZoom:(z:number)=>void;pick:((lat:number,lon:number)=>void)|null;selected?:IncidentRecord}){
 const map=useMapEvents({zoomend:()=>onZoom(map.getZoom()),click:e=>pick?.(e.latlng.lat,e.latlng.lng)})
 const id=selected?.incident_id,lat=selected?.lat,lon=selected?.lon,zone=selected?.zone
 useEffect(()=>{if(id&&zone)map.panInside(markerPos(zone,id,lat,lon),{padding:[70,70]})},[id,zone,lat,lon,map])
 useEffect(()=>{const observer=new ResizeObserver(()=>map.invalidateSize({pan:false}));observer.observe(map.getContainer());return ()=>observer.disconnect()},[map])
 return null
}
