import { memo, useState } from 'react';
import { Ambulance, Crosshair, MapPin, Minus, Plus, Radio, Truck } from 'lucide-react';
import { PESHAWAR_ROADS, ROAD_WIDTH } from '../data/peshawarRoads';
import { pointAlong, type Pt } from '../components/ops/opsRouter';
import { project, reportTime, stages, type DispatchPlan, type Scenario } from './replay';

const CENTER = { x: 0, z: -0.30 };
const LIMITS = { width: 10.4, height: 6.5 };
const roadLayers = Object.keys(ROAD_WIDTH).map((cls) => ({
  cls,
  path: PESHAWAR_ROADS.filter((road) => road.cls === cls).map(({ pts }) => 'M' + pts.map(([x, z]) => `${x},${z}`).join('L')).join(''),
}));
const labels = [
  { label: 'HAYATABAD', x: -4.1, z: 1.75 },
  { label: 'UNIVERSITY TOWN', x: -2.9, z: -0.38 },
  { label: 'CANTONMENT', x: -1.0, z: 0.7 },
  { label: 'PESHAWAR', x: 0.6, z: -0.95 },
  { label: 'GULBAHAR', x: 3.32, z: 0.23 },
  { label: 'RING ROAD', x: 2.7, z: 2.01 },
  { label: 'NORTHERN BYPASS', x: 1.1, z: -2.63 },
];

const RoadLayers = memo(function RoadLayers() {
  return <>{roadLayers.map(({ cls, path }) => <path key={cls} className={`road road-${cls}`} d={path} vectorEffect="non-scaling-stroke" />)}</>;
});

interface MapProps {
  scenario: Scenario;
  plan: DispatchPlan;
  elapsed: number;
  selected: number;
  onSelect: (report: number) => void;
  reducedMotion: boolean;
}

export function IncidentMap({ scenario, plan, elapsed, selected, onSelect, reducedMotion }: MapProps) {
  const [zoom, setZoom] = useState(1);
  const width = LIMITS.width / zoom;
  const height = LIMITS.height / zoom;
  const left = CENTER.x - width / 2;
  const top = CENTER.z - height / 2;
  const position = ({ x, z }: Pt) => ({ left: `${(x - left) / width * 100}%`, top: `${(z - top) / height * 100}%` });
  const visible = (p: Pt) => p.x >= left && p.x <= left + width && p.z >= top && p.z <= top + height;
  const route = elapsed >= stages[5].time ? plan.route : null;
  const arrived = elapsed >= stages[6].time;
  const travel = reducedMotion ? Number(arrived) : Math.min(1, (elapsed - stages[5].time) / (stages[6].time - stages[5].time));
  const responder = route && pointAlong(route, travel * route.total);
  const unitBase = route?.path[0];
  const UnitIcon = plan.unit?.type === 'ambulance' ? Ambulance : Truck;
  return <section className="civic-panel civic-map" aria-label="Peshawar incident map">
    <header className="civic-panel-head">
      <div><h2><MapPin /> Peshawar incident map</h2><p>Bundled road network</p></div>
      <span className="civic-chip"><Radio /> Offline map</span>
    </header>
    <div className="civic-map-canvas">
      <svg viewBox={`${left} ${top} ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Peshawar streets and simulated response routes">
        <RoadLayers />
        {route && <polyline className="civic-road-route" data-testid="dispatch-route" vectorEffect="non-scaling-stroke" points={route.path.map(({ x, z }) => `${x},${z}`).join(' ')} />}
      </svg>
      {labels.filter(visible).map((label) => <span className="civic-map-label" key={label.label} style={position(label)}>{label.label}</span>)}
      {scenario.reports.map((report, index) => {
        if (elapsed < reportTime(index)) return null;
        const point = project(report.lat, report.lon);
        if (!visible(point)) return null;
        return <button key={report.id} className="civic-marker" type="button" style={position(point)} aria-label={`Select report ${index + 1} from ${report.source}`} aria-pressed={selected === index} onClick={() => onSelect(index)}><MapPin size={16} /></button>;
      })}
      {unitBase && visible(unitBase) && <span className="civic-map-base" style={position(unitBase)} title={plan.unit?.base} />}
      {responder && visible(responder) && <span className="civic-responder" style={position(responder)} title={`${plan.unit?.resource_id} ${arrived ? 'arrived' : 'en route'}`} data-testid="map-unit"><UnitIcon size={16} /><b>{plan.unit?.resource_id}</b></span>}
      {elapsed < reportTime(0) && <div className="civic-map-empty"><Radio size={17} /> Waiting for fixture reports</div>}
      <div className="civic-map-controls" aria-label="Map zoom">
        <button type="button" aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(2, value + .25))} disabled={zoom === 2}><Plus size={16} /></button>
        <button type="button" aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(.75, value - .25))} disabled={zoom === .75}><Minus size={16} /></button>
        <button type="button" aria-label="Reset map zoom" onClick={() => setZoom(1)}><Crosshair size={16} /></button>
      </div>
      <span className="civic-compass" aria-hidden="true">↑<small>N</small></span>
    </div>
    <footer className="civic-map-key">
      <div><span><i className="incident-key" /> Report</span><span><i className="route-key" /> Active route</span></div>
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
    </footer>
  </section>;
}
