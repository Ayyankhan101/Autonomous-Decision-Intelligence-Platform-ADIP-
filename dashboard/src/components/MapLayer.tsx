import type React from 'react';
import { lazy, Suspense } from 'react';
import { MapPin, Radio } from 'lucide-react';
import type { DecisionRecord, IncidentRecord, Resource } from '../types/api';
import { IncidentList } from './IncidentList';
import { FleetPool } from './FleetPool';

const PeshawarMap = lazy(() => import('./PeshawarMap').then((module) => ({ default: module.PeshawarMap })));

interface MapLayerProps {
  incidents: IncidentRecord[];
  decisions: DecisionRecord[];
  resources: Resource[];
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  newIncidentIds?: string[];
  hasSnapshot: boolean;
  showIncidentQueue?: boolean;
  showFleet?: boolean;
}

export const MapLayer: React.FC<MapLayerProps> = ({ incidents, decisions, resources, selectedIncidentId, onSelectIncident, newIncidentIds, hasSnapshot, showIncidentQueue = true, showFleet = true }) => (
  <section className="space-y-4" aria-label="City monitoring">
    <div className={`monitoring-grid ${showIncidentQueue ? '' : 'map-only'}`}>
      <section className="surface-panel map-panel">
        <div className="panel-heading">
          <div className="panel-title"><span className="panel-icon cyan"><MapPin size={17} /></span><div><h3>City monitoring</h3><p>Server incident data · Bundled Peshawar roads</p></div></div>
          <div className="panel-count"><span className="status-dot" />{incidents.length} {incidents.length === 1 ? 'incident' : 'incidents'}</div>
        </div>
        <div className="map-canvas"><Suspense fallback={<p className="civic-loading" role="status">Loading Peshawar roads…</p>}><PeshawarMap incidents={incidents} decisions={decisions} resources={resources} selectedIncidentId={selectedIncidentId} onSelectIncident={onSelectIncident} newIncidentIds={newIncidentIds} /></Suspense></div>
        <div className="map-legend" aria-label="Map legend">
          <span><i className="legend-dot incident" />Incidents · color by priority</span>
          <span><i className="legend-symbol ambulance">▲</i>Ambulance</span>
          <span><i className="legend-symbol fire">■</i>Fire</span>
          <span><i className="legend-symbol police">●</i>Police</span>
          <span><i className="legend-symbol flood">◆</i>Flood response</span>
          <span><i className="legend-symbol traffic">▬</i>Traffic</span>
          <span><i className="legend-symbol" style={{ color: 'var(--app-success)' }}>━</i>Response route</span>
          <span className="map-attribution">OpenStreetMap</span>
        </div>
      </section>
      {showIncidentQueue && <section className="surface-panel incidents-panel">
        <div className="panel-heading">
          <div className="panel-title"><span className="panel-icon blue"><Radio size={17} /></span><div><h3>Active Incidents</h3><p>Select an incident to inspect its response</p></div></div>
          <span className="count-badge">{incidents.length}</span>
        </div>
        {incidents.length === 0 ? (
          <div className="empty-state"><Radio size={24} /><strong>{hasSnapshot ? 'No active incidents' : 'Waiting for operational data'}</strong><span>{hasSnapshot ? 'Your city is currently being monitored. New incidents will appear here.' : 'The incident feed will appear here when the backend snapshot arrives.'}</span></div>
        ) : <IncidentList incidents={incidents} decisions={decisions} selectedIncidentId={selectedIncidentId} onSelectIncident={onSelectIncident} newIncidentIds={newIncidentIds} />}
      </section>}
    </div>
    {showFleet && <FleetPool resources={resources} />}
  </section>
);
