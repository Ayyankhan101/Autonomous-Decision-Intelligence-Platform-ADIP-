import type { FeedsResponse, StatePayload } from '../types/api';
import { ContextStrip } from './ContextStrip';
import { RouteControls } from './EventRail';
import { PlaybackSpeed } from './ExecutionStatus';
import { Panel } from './parts';
import { PolicySandbox } from './PolicySandbox';
import { SimulationControls } from './SimulationControls';

interface SettingsPageProps {
  state: StatePayload | null;
  feeds: FeedsResponse | null;
  visionStatus: string | null;
  isConnected: boolean;
  isRefreshing: boolean;
  refresh: () => void;
  onReset: () => void;
}

/** Everything that changes how the simulation behaves. Incidents are handled in City Operations. */
export function SettingsPage({ state, feeds, visionStatus, isConnected, isRefreshing, refresh, onReset }: SettingsPageProps) {
  const live = state?.feed_mode === 'live';
  return (
    <div className="px page settings">
      <section aria-label="Simulation and AI engines">
        <SimulationControls
          running={state?.running ?? false}
          sessionSeed={state?.session_seed ?? 42}
          scenarioSeed={state?.scenario_seed ?? 7}
          incidentCount={state?.incident_count ?? 0}
          decisionCount={state?.decision_count ?? 0}
          layaMode={state?.laya_mode ?? 'mock'}
          layaStatus={state?.last_laya_status}
          visionMode={state?.vision_mode ?? 'mock'}
          visionStatus={visionStatus}
          isLive={live}
          isRefreshing={isRefreshing}
          onRefresh={refresh}
          onReset={onReset}
        />
      </section>
      <Panel title="Simulated travel" note="Moves assigned units along roads. Positions are simulated and never come from GPS.">
        {live ? (
          <p className="soft">Not available with live feeds. No vehicle tracking is connected.</p>
        ) : (
          <div className="twin-inline">
            <PlaybackSpeed refresh={refresh} connected={isConnected} />
            <RouteControls />
          </div>
        )}
      </Panel>
      <Panel title="Policy position" note="Changes how policy ranks units and priority. It never removes the safety holds.">
        <PolicySandbox
          position={state?.policy_position ?? 'RESPONSE_TIME'}
          objectiveWeights={state?.objective_weights}
          onRefresh={refresh}
        />
      </Panel>
      <Panel title="Outside feeds" note="City-wide context only. A feed never creates an incident.">
        <div className="feed-tools">
          <ContextStrip feeds={feeds} />
        </div>
      </Panel>
    </div>
  );
}
