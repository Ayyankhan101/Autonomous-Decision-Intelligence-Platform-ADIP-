import { useState } from 'react';
import { api } from '../services/api';
import { useTravel } from './ops/journeys';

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
          title="Run eligible assignments in this simulated session until a reset"
        >
          Enable simulated travel
        </button>
      )}
      {error && <span role="alert">{error}</span>}
    </>
  );
}
