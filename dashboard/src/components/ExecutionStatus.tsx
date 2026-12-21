import { useState } from 'react';
import { api } from '../services/api';
import type { IncidentType } from '../types/api';
import { useTravel } from './ops/journeys';
import { describeUnit } from './ops/executionText';

export function PlaybackSpeed({
  refresh,
  connected,
}: {
  refresh: () => void;
  connected: boolean;
}) {
  const execution = useTravel()?.execution;
  const [saving, save] = useState(false);
  const [error, setError] = useState('');
  if (!execution) return null;
  async function configure(speed: number) {
    save(true);
    setError('');
    try {
      await api.setExecutionSpeed(speed);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      save(false);
    }
  }
  return (
    <>
      {execution.enabled ? (
        <label className="sim-speed">
          Speed
          <select
            disabled={saving || !connected}
            value={execution.speed}
            onChange={(e) => void configure(Number(e.target.value))}
          >
            {[1, 2, 4, 8, 16].map((speed) => (
              <option value={speed} key={speed}>
                {speed}×
              </option>
            ))}
          </select>
        </label>
      ) : (
        <button
          disabled={saving || !connected}
          onClick={() => void configure(4)}
          title="Run eligible assignments in this mock session until reset"
        >
          Enable simulated travel
        </button>
      )}
      {error && <span role="alert">{error}</span>}
    </>
  );
}

export function ExecutionStatus({
  incident,
  kind,
}: {
  incident: string;
  kind: IncidentType;
}) {
  const execution = useTravel()?.execution;
  if (!execution?.enabled) return null;
  const team = execution.units.filter((u) => u.incident_id === incident);
  if (!team.length)
    return (
      <p>
        {execution.events.some(
          (e) => e.incident_id === incident && e.phase === 'resolved',
        )
          ? 'Resolved under simulation rules. See the timeline for releases.'
          : 'No confirmed journey.'}
      </p>
    );
  return (
    <div className="execution-status" aria-live="polite">
      {team.map((u) => (
        <div key={u.resource_id} data-stage={u.phase}>
          <p>{describeUnit(u)}</p>
          {u.phase === 'responding' && (
            <small>
              Exercise duration · {execution.response_seconds[kind]}s
            </small>
          )}
          {u.eta_s != null && u.progress != null && (
            <>
              <progress
                max={1}
                value={u.progress}
                aria-label={u.resource_id + ' simulated journey'}
              />
              <small>
                {Math.round(u.progress * 100)}% ·{' '}
                {Math.round(u.remaining_m ?? 0)} m left · ETA {u.eta_s}s
                simulated
              </small>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
