import type { FeedsResponse, StatePayload } from '../types/api';
import { clockMoves, runClock } from '../lib/clock';
import { api } from '../services/api';
import { ContextStrip } from './ContextStrip';
import { RouteControls } from './EventRail';
import { PlaybackSpeed } from './ExecutionStatus';
import { Panel } from './parts';
import { PolicySandbox } from './PolicySandbox';
import { Guarded } from './shell/Guarded';
import { HealthPanel } from './shell/HealthPanel';
import { RolesPanel } from './shell/RolesPanel';
import { SimulationControls } from './SimulationControls';

interface SettingsPageProps {
  state: StatePayload | null;
  feeds: FeedsResponse | null;
  visionStatus: string | null;
  isConnected: boolean;
  isRefreshing: boolean;
  refresh: () => void;
  onReset: () => void;
  lastError?: string | null;
}

/**
 * Everything that changes how the simulation behaves, who may do what, and how the backend is doing.
 * Incidents are handled in City Operations. A group of controls that the role may not use is switched off, with the reason.
 */
export function SettingsPage({ state, feeds, visionStatus, isConnected, isRefreshing, refresh, onReset, lastError }: SettingsPageProps) {
  const live = state?.feed_mode === 'live';
  // A feed that nobody set up is not asked, so it does not count. System Diagnostics counts the same way.
  const asked = feeds?.feeds.filter((feed) => feed.detail !== 'not_configured') ?? [];
  return (
    <div className="px page settings">
      <section aria-label="Simulation and AI models">
        <Guarded permission="simulate" label="Simulation and AI models">
          <SimulationControls
            running={clockMoves(state)}
            onResume={() => runClock(api, state)}
            sessionSeed={state?.session_seed ?? 42}
            scenarioSeed={state?.scenario_seed ?? 7}
            incidentCount={state?.incident_count ?? 0}
            decisionCount={state?.decision_count ?? 0}
            layaMode={state?.laya_mode ?? 'mock'}
            layaLiveOn={state?.laya_live_on}
            layaStatus={state?.last_laya_status}
            visionMode={state?.vision_mode ?? 'mock'}
            visionStatus={visionStatus}
            isLive={live}
            isConnected={isConnected}
            isRefreshing={isRefreshing}
            onRefresh={refresh}
            onReset={onReset}
          />
        </Guarded>
      </section>
      <Panel title="Simulated travel" note="Moves assigned units along roads. Positions are simulated and never come from GPS.">
        {live ? (
          <p className="soft">Not available with live feeds. No vehicle tracking is connected.</p>
        ) : (
          <Guarded permission="simulate" label="Simulated travel">
            <div className="twin-inline">
              <PlaybackSpeed refresh={refresh} connected={isConnected} />
              <RouteControls />
            </div>
          </Guarded>
        )}
      </Panel>
      <Panel title="Policy position" note="Changes how policy ranks units and priority. It never removes the safety holds.">
        <Guarded permission="policy" label="Policy position">
          <PolicySandbox
            position={state?.policy_position ?? 'RESPONSE_TIME'}
            objectiveWeights={state?.objective_weights}
            onRefresh={refresh}
          />
        </Guarded>
      </Panel>
      <Panel title="Outside feeds" note="City-wide context only. A feed never creates an incident.">
        {feeds?.mode === 'mock' ? (
          <p>
            {asked.length
              ? `${asked.filter((feed) => feed.ok).length} of ${asked.length} public sources answered last time. The Dashboard shows them under Real feeds, for information only.`
              : 'Off in the simulation environment.'}
          </p>
        ) : (
          <>
            <p>{feeds ? `${asked.filter((feed) => feed.ok).length} of ${asked.length} feeds answered last time.` : 'No data yet.'}</p>
            <div className="feed-tools">
              <ContextStrip feeds={feeds} />
            </div>
          </>
        )}
        <p className="soft">
          The 2D map loads its tiles from OpenStreetMap (tile.openstreetmap.org), also in the simulation environment. OpenStreetMap sees your address and the area on
          the map. The fonts and every other file come from this app.
        </p>
      </Panel>
      <RolesPanel />
      <HealthPanel state={state} visionStatus={visionStatus} isConnected={isConnected} lastError={lastError} />
    </div>
  );
}
