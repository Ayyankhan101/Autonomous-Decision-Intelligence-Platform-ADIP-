import { useState } from 'react';
import type React from 'react';
import { MapPin, Radio } from 'lucide-react';
import type { DecisionRecord, IncidentRecord, Resource } from '../types/api';
import { PeshawarMap } from './PeshawarMap';
import { IncidentList } from './IncidentList';
import { FleetPool } from './FleetPool';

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
  live?: boolean;
  point?: import('./PeshawarMap').MapPoint | null;
  onPick?: (point: import('./PeshawarMap').MapPoint) => void;
  cityView?: React.ReactNode;
  fleet?: React.ReactNode;
  inspector?: React.ReactNode;
}

export const MapLayer: React.FC<MapLayerProps> = ({
  incidents,
  decisions,
  resources,
  selectedIncidentId,
  onSelectIncident,
  newIncidentIds,
  hasSnapshot,
  showIncidentQueue = true,
  showFleet = true,
  fleet,
  cityView,
  inspector,
  live,
  point,
  onPick,
}) => {
  const [showRoster, setShowRoster] = useState(false);
  return (
    <section className="space-y-4" aria-label="City monitoring">
      <div className={`monitoring-grid ${showIncidentQueue ? '' : 'map-only'}`}>
        <section className="surface-panel map-panel">
          <div className="panel-heading">
            <div className="panel-title">
              <span className="panel-icon cyan">
                <MapPin size={17} />
              </span>
              <div>
                <h3>Live City Monitoring</h3>
                <p>
                  Peshawar ·{' '}
                  {live
                    ? 'External feed'
                    : 'Simulation · missing positions estimated by zone'}
                </p>
              </div>
            </div>
            <div className="panel-count">
              <span className="status-dot" />
              {incidents.length}{' '}
              {incidents.length === 1 ? 'incident' : 'incidents'}
            </div>
          </div>
          <div className="map-canvas">
            {cityView ?? (
              <PeshawarMap
                frameRoute
                point={point}
                onPick={onPick}
                live={live}
                incidents={incidents}
                decisions={decisions}
                resources={resources}
                selectedIncidentId={selectedIncidentId}
                onSelectIncident={onSelectIncident}
                newIncidentIds={newIncidentIds}
              />
            )}
          </div>
          {!cityView && (
            <div className="map-legend" aria-label="Map legend">
              <span>
                <i className="legend-dot incident" />
                Incidents · color by priority
              </span>
              <span>
                <i className="legend-symbol ambulance">▲</i>Ambulance
              </span>
              <span>
                <i className="legend-symbol fire">■</i>Fire
              </span>
              <span>
                <i className="legend-symbol police">●</i>Police
              </span>
              <span>
                <i className="legend-symbol flood">◆</i>Flood response
              </span>
              <span>
                <i className="legend-symbol traffic">▬</i>Traffic
              </span>
              <span className="map-attribution">OpenStreetMap</span>
            </div>
          )}
        </section>
        {showIncidentQueue && (
          <aside className="twin-side">
            <div className="workspace-context-switch" aria-label="Map context">
              <button
                aria-pressed={!showRoster}
                onClick={() => setShowRoster(false)}
              >
                Incidents
              </button>
              <button
                aria-pressed={showRoster}
                onClick={() => setShowRoster(true)}
              >
                Fleet{' '}
                <span>
                  {resources.filter((r) => r.status === 'available').length}{' '}
                  ready
                </span>
              </button>
            </div>
            {showRoster ? (
              fleet
            ) : (
              <>
                {inspector && incidents.length > 0 && (
                  <div className="context-inspector">{inspector}</div>
                )}
                <section className="surface-panel incidents-panel">
                  {incidents.length === 0 ? (
                    <div className="empty-state">
                      <Radio size={24} />
                      <strong>
                        {hasSnapshot
                          ? 'No active incidents'
                          : 'Waiting for operational data'}
                      </strong>
                      <span>
                        {hasSnapshot
                          ? 'Your city is currently being monitored. New incidents will appear here.'
                          : 'The incident feed will appear here when the backend snapshot arrives.'}
                      </span>
                    </div>
                  ) : (
                    <IncidentList
                      incidents={incidents}
                      decisions={decisions}
                      selectedIncidentId={selectedIncidentId}
                      onSelectIncident={onSelectIncident}
                      newIncidentIds={newIncidentIds}
                    />
                  )}
                </section>
              </>
            )}
          </aside>
        )}
      </div>
      {showFleet && (
        <details className="twin-fleet">
          <summary>
            Fleet availability ·{' '}
            {resources.filter((r) => r.status === 'available').length} of{' '}
            {resources.length} ready
          </summary>
          <FleetPool resources={resources} />
        </details>
      )}
    </section>
  );
};
