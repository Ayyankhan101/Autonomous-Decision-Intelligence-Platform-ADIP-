import { useState } from 'react';
import { useCan } from '../hooks/useAccess';
import { LAYA_PLACE } from '../lib/engine';
import { denyReason } from '../lib/roles';
import { api } from '../services/api';
import type { LayaRunMode, StatePayload } from '../types/api';

/** Who gives the AI recommendations of the next cases: fixed test answers, or the real Laya model. */
export function LayaSwitch({ state, online, onChanged }: { state: StatePayload; online: boolean; onChanged: () => void }) {
  const may = useCan('simulate');
  const [asked, setAsked] = useState<LayaRunMode | null>(null);
  const [problem, setProblem] = useState('');
  const place = LAYA_PLACE[state.laya_live_on ?? 'this computer'];
  const real = state.laya_mode === 'live';

  const choose = async (mode: LayaRunMode) => {
    setAsked(mode);
    setProblem('');
    try {
      await api.setLayaMode(mode);
      onChanged();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setAsked(null);
    }
  };

  const option = (mode: LayaRunMode, on: boolean, label: string) => (
    <button type="button" aria-pressed={on} disabled={!may || !online || asked !== null} onClick={() => !on && choose(mode)}>
      {label}
    </button>
  );

  return (
    <div className="laya-switch">
      <div role="group" aria-label="Who gives the AI recommendations">
        {option('mock', !real, 'Simulated answers')}
        {option('live', real, 'Real Laya model')}
      </div>
      <p role="status">
        {asked === 'live'
          ? `Starting the model ${place}. This can take up to a minute.`
          : problem ||
            (real
              ? `New cases ask the real Laya model ${place}. The policy rules still decide.`
              : 'New cases get fixed test answers, and no model runs. The policy rules still decide.')}
        {!may && ` ${denyReason([], 'simulate')}`}
      </p>
    </div>
  );
}
