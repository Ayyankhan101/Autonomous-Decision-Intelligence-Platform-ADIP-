import { describe, expect, it } from 'vitest';
import type { StatePayload } from '../types/api';
import { clockMoves, isPausedError, runClock } from './clock';

const state = (running: boolean, enabled?: boolean, feed_mode: StatePayload['feed_mode'] = 'mock') =>
  ({ running, feed_mode, ...(enabled !== undefined && { execution: { enabled, speed: 4 } }) }) as StatePayload;

const fake = (fail?: string) => {
  const calls: string[] = [];
  const call = (name: string) => {
    calls.push(name);
    return name === fail ? Promise.reject(new Error(`${name} failed`)) : Promise.resolve({ ok: true });
  };
  return {
    calls,
    api: {
      resumeSimulation: () => call('resume'),
      setExecutionSpeed: (speed: number) => call(`travel ${speed}`),
    } as unknown as Parameters<typeof runClock>[0],
  };
};

describe('the simulation clock', () => {
  it('does not run while simulated travel is off, whatever the backend calls it', () => {
    expect(clockMoves(state(true, false))).toBe(false);
    expect(clockMoves(state(true, true))).toBe(true);
    expect(clockMoves(state(false, true))).toBe(false);
  });

  it('believes the backend where vehicles cannot be simulated', () => {
    expect(clockMoves(state(true))).toBe(true);
    expect(clockMoves(state(true, false, 'live'))).toBe(true);
    expect(clockMoves(null)).toBe(false);
  });
});

describe('one press that starts the simulation', () => {
  it('also turns simulated travel on, because nothing moves without it', async () => {
    const { api, calls } = fake();
    await runClock(api, state(false, false));
    expect(calls).toEqual(['resume', 'travel 4']);
  });

  it('leaves the travel speed alone when travel is already on, and where there is none', async () => {
    for (const given of [state(false, true), state(false), state(false, false, 'live')]) {
      const { api, calls } = fake();
      await runClock(api, given);
      expect(calls).toEqual(['resume']);
    }
  });

  it('reports a travel failure, after the clock was given back', async () => {
    const { api, calls } = fake('travel 4');
    await expect(runClock(api, state(false, false))).rejects.toThrow('travel 4 failed');
    expect(calls[0]).toBe('resume');
  });
});

describe('a report that the backend refuses because of a pause', () => {
  it('is told apart from every other failure', () => {
    expect(isPausedError(new Error('[409] simulation paused; resume to inject'))).toBe(true);
    expect(isPausedError(new Error('[409] incident is resolved'))).toBe(false);
    expect(isPausedError('Failed to fetch')).toBe(false);
  });
});
