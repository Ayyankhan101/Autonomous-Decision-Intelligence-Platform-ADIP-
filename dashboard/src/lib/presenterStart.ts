/** Scenario 3 is the isolated what-if comparison; 0-2 are the story scenarios. */
const WHAT_IF = 3;

export interface StartInput {
  scenario: number;
  /** Mock feed with the road simulation available. Live and station fleets cannot move vehicles. */
  supported: boolean;
  /** Operator ticked "Run eligible assignments until reset". */
  execute: boolean;
  /** Operator ticked "Start a fresh session". */
  fresh: boolean;
  /** Incidents exist or the clock is running, so a reset would discard something. */
  hasOpenWork: boolean;
  executionEnabled: boolean;
  hasIncidents: boolean;
}

export interface StartPlan {
  /** Call the existing start endpoint, which clears session state (incidents, vehicles, trust penalties). */
  reset: boolean;
  /** Turn on the road simulation after (or without) the reset. */
  enableExecution: boolean;
  /** Ask the operator before discarding existing work. */
  needsConfirm: boolean;
  /** Plain-English line shown under the scenario description. */
  note: string;
}

/**
 * Every story scenario starts from a clean session when the simulation is available.
 * Source-trust penalties persist for a whole session, so a story that begins on top of an
 * earlier one can be held for human review for reasons the viewer never saw. The reset uses
 * the existing start endpoint: nothing here changes policy or skips human review.
 */
export function planStart(input: StartInput): StartPlan {
  if (input.scenario === WHAT_IF) {
    return {
      reset: false,
      enableExecution: false,
      needsConfirm: false,
      note: input.hasIncidents ? '' : 'Report an incident first.',
    };
  }
  if (!input.supported) {
    return {
      reset: false,
      enableExecution: false,
      needsConfirm: false,
      note: 'This session cannot simulate vehicle journeys, so no vehicle will move. Reports are added to the current session.',
    };
  }
  const reset = input.execute && input.fresh;
  return {
    reset,
    enableExecution: input.execute && (reset || !input.executionEnabled),
    needsConfirm: reset && input.hasOpenWork,
    note: reset
      ? 'Starts a new simulation. Existing incidents and vehicle activity will be cleared.'
      : 'Adds reports to this session and resumes it if paused. Earlier reports stay in this session and can still affect how new reports are judged.',
  };
}
