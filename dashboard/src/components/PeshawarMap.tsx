import React, { useEffect, useMemo, useState } from 'react';
import { signText } from '../lib/cases';
import { MapContainer, TileLayer, Polygon, Polyline, Marker, Tooltip, CircleMarker, useMapEvents, useMap } from 'react-leaflet';
import {useTravel,type Journey} from './ops/journeys'
import {useOpsStore} from './ops/opsStore'
import {unproject, INCIDENT_TYPE_LABEL, RESOURCE_TYPE_LABEL} from './ops/opsData'
import {HOUSE,groupNear,stationText,stationsOf,type Station} from './ops/stations'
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
import { UNIT_COLORS, incidentMark, type IncidentMark } from '../theme/colors';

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

/** The most urgent first: it gives a group of incidents its colour. */
const URGENCY='C!?HPM–L×'
/** Below this zoom the units that wait at the stations of a zone are a number beside its name. */
const STREET_ZOOM=14
const NO_JOURNEYS:ReadonlyMap<string,Journey>=new Map()
/** Pixels between two pins at which they would cover each other. */
const PIN_GAP=24

function pixelsApart([lat,lon]:[number,number],[lat2,lon2]:[number,number],zoom:number){
 const perDegree=256*2**zoom/360
 return Math.hypot((lon-lon2)*perDegree,(lat-lat2)*perDegree/Math.cos(lat*Math.PI/180))
}

/** The point of the zone's upper edge above its middle. The name goes there, away from the units and the incidents. */
function zoneTop(polygon:[number,number][],lon:number):[number,number]{
 let top=-90
 polygon.forEach(([lat,x],n)=>{
  const [lat2,x2]=polygon[(n+1)%polygon.length]
  if(x!==x2&&(x-lon)*(x2-lon)<=0)top=Math.max(top,lat+(lat2-lat)*(lon-x)/(x2-x))
 })
 return [top,lon]
}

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
  const size = selected ? 32 : 22;
  const pulse = inc.lifecycle!=='resolved' && decision?.priority === 'CRITICAL' ? 'animation:jev-pulse 1.4s ease-in-out infinite;' : '';
  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div title="${escapeHtml(inc.incident_id)}" style="width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;border-radius:9999px;background:${color};color:#0b0f19;font:800 ${selected ? 16 : 12}px/1 'Manrope',sans-serif;border:2px solid #0b0f19;${ring}${pulse}">${mark?.letter??''}</div>`,
  });
}

function unitIcon(res: Resource, size: number): L.DivIcon {
  const color = UNIT_COLORS[res.status] ?? '#94a3b8';
  const shape = UNIT_SHAPES[res.type] ?? '■';
  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div title="${escapeHtml(res.resource_id)}" style="width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;color:${color};font-size:${Math.round(size*0.72)}px;line-height:1;background:#0b0f19;border:1px solid ${color};border-radius:4px;">${shape}</div>`,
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
  return routes.length ? <button type="button" onClick={fit} className="map-fit">Fit routes on map</button> : null;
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
 const [stations,setStations]=useState(true)
 const [fleet,setFleet]=useState('all')
 const [ownPicking,setPicking]=useState(false)
 const picking=placing||ownPicking
 const [error,setError]=useState('')
 const selection=useOpsStore(s=>s.selection)
 const quiet=useOpsStore(s=>s.quietRoutes)
 const untold=useOpsStore(s=>s.untold)
 const ownRoute=(r:Journey)=>r.incident===selectedIncidentId
 const located=(r:Resource|IncidentRecord)=>!live || (r.lat!=null && r.lon!=null)
 const visibleRoutes=[...(travel?.journeys.values()??[])].filter(r=>routes && r.track && !(quiet && ownRoute(r)) && (fleet==='all'||resources.some(u=>u.resource_id===r.id&&u.type===fleet)))
 const [zoom,setZoom]=useState(12)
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

  const markOf = (inc: IncidentRecord) => {
    const decision = inc.incident_id === untold ? undefined : decisionByIncident.get(inc.incident_id);
    return inc.lifecycle === 'resolved' ? undefined : incidentMark(decision?.priority, decision?.state);
  };
  const urgency = (inc: IncidentRecord) => {
    const at = URGENCY.indexOf(markOf(inc)?.letter ?? ' ');
    return at < 0 ? URGENCY.length : at;
  };
  // Pins that would cover each other become one sign, except the open case and at street level.
  const groups: IncidentRecord[][] = [];
  for (const inc of incidents.filter(located).sort((a, b) => urgency(a) - urgency(b))) {
    const at = markerPos(inc.zone, inc.incident_id, inc.lat, inc.lon);
    const near = zoom < 15 && inc.incident_id !== selectedIncidentId && groups.find(([first]) => first.incident_id !== selectedIncidentId && pixelsApart(markerPos(first.zone, first.incident_id, first.lat, first.lon), at, zoom) < PIN_GAP);
    if (near) near.push(inc);
    else groups.push([inc]);
  }

  // Stations that would cover each other are one house with a number. The unit filter also picks their service.
  const houses = stations ? groupNear(
    stationsOf(resources.filter((r) => fleet === 'all' || fleet === 'none' || r.type === fleet), travel?.journeys ?? NO_JOURNEYS),
    (a, b) => pixelsApart(unproject(a), unproject(b), zoom) < PIN_GAP,
  ) : [];

  // A unit that works on a case is always drawn. Waiting units are counted beside the zone name until the map is close.
  const units = resources.filter((r) => located(r) && (fleet === 'all' || r.type === fleet));
  const waits = (r: Resource) => zones && zoom < STREET_ZOOM && (r.status === 'available' || r.status === 'offline') && !travel?.journeys.has(r.resource_id) && selection?.id !== r.resource_id;
  const zoneText = (zone: Zone) => {
    const waiting = units.filter((r) => r.zone === zone && waits(r));
    const ready = waiting.filter((r) => r.status === 'available').length;
    const parts: [number, string][] = [[incidentByZone.get(zone) ?? 0, 'open'], [ready, 'ready'], [waiting.length - ready, 'offline']];
    return parts.filter(([count]) => count > 0).map(([count, word]) => ` · ${count} ${word}`).join('');
  };

  const zoneFill = (zoneId: Zone): { color: string; fillColor: string; weight: number; fillOpacity: number } => {
    const count = incidentByZone.get(zoneId) ?? 0;
    const fillColor = `var(--map-zone-${Math.min(count, 3)})`;
    return { color: 'var(--map-line)', fillColor, weight: 1.2, fillOpacity: 0.22 };
  };

  return (
    <div className={picking ? 'map-picking' : undefined} style={{ position: 'relative', height: '100%', width: '100%' }}>
    <MapContainer
      center={PESHAWAR_CENTER}
      zoom={12}
      minZoom={11}
      maxZoom={16}
      className="h-full w-full rounded-lg z-0"
      style={{ background: 'var(--map-ground)' }}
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
          position={zoneTop(z.polygon, z.centroid[1])}
          interactive={false}
          icon={L.divIcon({
            className: '',
            iconSize: [240, 18],
            iconAnchor: [120, -3],
            html: `<div class="map-zone-name"><b>${z.name}</b>${zoneText(z.id)}</div>`,
          })}
        />
      ))}
      <MapEvents onZoom={setZoom} pick={picking?pick:null} selected={incidents.find(i=>i.incident_id===selectedIncidentId && located(i))}/>
      {point && <CircleMarker center={[point.lat,point.lon]} radius={8} pathOptions={{color:'#6366f1',fillOpacity:1}}/>}
      <FitRouteButton routes={visibleRoutes} />
      {frameRoute && <FrameRoute
        journey={quiet?undefined:visibleRoutes.find(j=>j.id===(selection?.kind==='resource'?selection.id:null))??visibleRoutes.find(j=>j.incident===selectedIncidentId)}
        incident={incidents.find(item=>item.incident_id===selectedIncidentId && located(item))}
      />}
      {visibleRoutes.map(r=> <React.Fragment key={r.id}>
        <Polyline positions={r.track!.path.map(unproject)} pathOptions={{color:ownRoute(r)?'#0891b2':'#64748b',weight:ownRoute(r)?5:2,opacity:ownRoute(r)?1:.6,dashArray:r.source==='Street sketch'?'6 5':undefined}}>
         <Tooltip sticky>{r.id} · {r.source} · estimated path</Tooltip>
        </Polyline>
        {ownRoute(r) && <CircleMarker center={unproject(r.track!.path[0])} radius={5} pathOptions={{color:'#0891b2',fillOpacity:1}}><Tooltip>{r.id} · route origin</Tooltip></CircleMarker>}
      </React.Fragment>)}
      {houses.map(group=><House key={group[0].id+picking} stations={group} still={picking}/>)}
      {units.filter(r=>!waits(r)).map(r=>{
        const pos=travel?.journeys.get(r.resource_id)?.point
        return <Marker key={r.resource_id} position={pos?unproject(pos):markerPos(r.zone,r.resource_id,r.lat,r.lon,.006)} icon={unitIcon(r,selection?.id===r.resource_id?26:r.status==='available'||r.status==='offline'?14:20)}
          eventHandlers={{click:()=>useOpsStore.getState().select({kind:'resource',id:r.resource_id})}}
          zIndexOffset={selection?.id===r.resource_id?250:-100}>
          <Tooltip permanent={selection?.id===r.resource_id} key={String(selection?.id===r.resource_id)}>{r.resource_id} · {RESOURCE_TYPE_LABEL[r.type]} · {r.status} {travel?.execution?.enabled?'· simulated location':pos?'· estimated':''}</Tooltip>
        </Marker>})}
      {groups.map(items=>{
        const inc=items[0]
        if(items.length>1)return <Cluster key={inc.incident_id} items={items} mark={markOf(inc)}/>
        return (
        <Marker
          key={inc.incident_id}
          position={markerPos(inc.zone, inc.incident_id, inc.lat, inc.lon)}
          icon={incidentIcon(
            inc,
            inc.incident_id===untold?undefined:decisionByIncident.get(inc.incident_id),
            newIncidentIds?.includes(inc.incident_id) ?? false,
            inc.incident_id === selectedIncidentId,
          )}
          eventHandlers={{ click: () => onSelectIncident(inc.incident_id) }}
          zIndexOffset={inc.incident_id===selectedIncidentId?200:100}
        ><Tooltip>{inc.incident_id} · {INCIDENT_TYPE_LABEL[inc.incident_type]} · {signText(inc,decisions.filter(d=>d.incident_id===inc.incident_id))}</Tooltip></Marker>
      )})}
    </MapContainer>
    <div className="map-options twin-inline">
      <details><summary>Layers</summary><div>
       <label><input type="checkbox" checked={zones} onChange={()=>setZones(!zones)}/> Zones</label>
       <label><input type="checkbox" checked={stations} onChange={()=>setStations(!stations)}/> Stations</label>
       <label><input type="checkbox" checked={routes} onChange={()=>setRoutes(!routes)}/> Routes</label>
       <select aria-label="Fleet filter" value={fleet} onChange={e=>setFleet(e.target.value)}><option value="all">All units</option><option value="none">Hide units</option>{Object.entries(RESOURCE_TYPE_LABEL).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select>
      </div></details>
      {onPick && <button aria-pressed={picking} onClick={()=>{setPicking(!picking);setZones(true);setError('');if(placing)onCancelPlacing?.()}}>{picking?'Cancel placement':'Place incident'}</button>}
      {picking && <span role="status">{error||'Choose a point in a zone'}</span>}
    </div>
    </div>
  );
};

function Cluster({items,mark}:{items:IncidentRecord[];mark?:IncidentMark}){
 const map=useMap()
 const i=items[0],position=markerPos(i.zone,i.incident_id,i.lat,i.lon)
 return <Marker position={position} zIndexOffset={150} icon={L.divIcon({className:'map-group',iconSize:[30,30],html:`<i style="border-color:${mark?.color??'#94a3b8'}">${items.length}</i>`})} eventHandlers={{click:()=>map.setView(position,Math.min(16,map.getZoom()+2))}}><Tooltip>{items.length} incidents{mark?`, most urgent: ${mark.label}`:''} · Click to zoom in</Tooltip></Marker>
}
/** One station with the sign of its service, or the number of stations that are too near to each other to show. */
function House({stations,still}:{stations:Station[];still:boolean}){
 const map=useMap()
 const position=unproject(stations[0])
 const sign=stations.length>1?String(stations.length):UNIT_SHAPES[stations[0].type]
 const texts=stations.map(stationText)
 const name=(stations.length>1?`${stations.length} stations. `:'')+texts.join('. ')
 const icon=useMemo(()=>L.divIcon({className:'map-station',iconSize:[24,34],iconAnchor:[12,33],tooltipAnchor:[12,-20],
  html:`<svg viewBox="0 0 24 34" aria-hidden="true"><path d="${HOUSE}"/></svg><b aria-hidden="true">${sign}</b><span class="sr-only">${escapeHtml(name)}</span>`}),[sign,name])
 // While a person places an incident, a click goes through the house to the map.
 return <Marker position={position} interactive={!still} zIndexOffset={-200} icon={icon} eventHandlers={{click:()=>map.setView(position,16)}}>
  <Tooltip>{texts.map(text=><div key={text}>{text}</div>)}</Tooltip>
 </Marker>
}
function MapEvents({onZoom,pick,selected}:{onZoom:(z:number)=>void;pick:((lat:number,lon:number)=>void)|null;selected?:IncidentRecord}){
 const map=useMapEvents({zoomend:()=>onZoom(map.getZoom()),click:e=>pick?.(e.latlng.lat,e.latlng.lng)})
 const id=selected?.incident_id,lat=selected?.lat,lon=selected?.lon,zone=selected?.zone
 useEffect(()=>{if(id&&zone)map.panInside(markerPos(zone,id,lat,lon),{padding:[70,70]})},[id,zone,lat,lon,map])
 useEffect(()=>{const observer=new ResizeObserver(()=>map.invalidateSize({pan:false}));observer.observe(map.getContainer());return ()=>observer.disconnect()},[map])
 return null
}
