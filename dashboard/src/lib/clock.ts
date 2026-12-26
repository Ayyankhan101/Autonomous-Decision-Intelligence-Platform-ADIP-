import type { api } from '../services/api';
import type { StatePayload } from '../types/api';

type ClockState = Pick<StatePayload, 'running' | 'feed_mode' | 'execution'> | null;

/** Simulated travel moves the clock of a mock session. While it is off, a session that "runs" stands still. */
const needsTravel = (state: ClockState) => state?.feed_mode === 'mock' && !!state.execution && !state.execution.enabled;

export const clockMoves = (state: ClockState) => !!state?.running && !needsTravel(state);

/** The clock starts first, so that missing road data cannot keep it stopped. That failure still reaches the caller. */
export async function runClock(client: Pick<typeof api, 'resumeSimulation' | 'setExecutionSpeed'>, state: ClockState) {
  await client.resumeSimulation();
  if (needsTravel(state)) await client.setExecutionSpeed(state!.execution!.speed);
}

/** The backend takes no report while a person has paused the simulation. */
export const isPausedError = (failure: unknown) => /simulation paused/.test(String(failure));
export const PAUSED_ERROR = 'The simulation is paused, so it takes no new reports. Start it first, then try again.';
