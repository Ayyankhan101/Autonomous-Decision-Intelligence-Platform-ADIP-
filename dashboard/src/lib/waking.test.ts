import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThrottledError } from '../services/api';
import { WAKE_GAP_MS, WAKE_LIMIT_MS, askWhileWaking, mayBeWaking } from './waking';

const timeout = () => new DOMException('x', 'TimeoutError');

describe('which failure can be a server that still starts', () => {
  it('takes no answer in time, and a gateway that has no answer from the server', () => {
    expect(mayBeWaking(timeout())).toBe(true);
    for (const status of [502, 504]) expect(mayBeWaking(new Error(`[${status}] server error: Bad Gateway`))).toBe(true);
  });

  it('does not take an answer of the server itself, or a browser without a connection', () => {
    expect(mayBeWaking(new Error('[500] server error: boom'))).toBe(false);
    expect(mayBeWaking(new Error('[503] server error: sign-in is busy, try again in a moment'))).toBe(false);
    expect(mayBeWaking(new Error('[401] missing or invalid bearer token'))).toBe(false);
    expect(mayBeWaking(new ThrottledError(5000))).toBe(false);
    expect(mayBeWaking(new TypeError('Failed to fetch'))).toBe(false);
    expect(mayBeWaking(new DOMException('x', 'AbortError'))).toBe(false);
  });
});

describe('asking until the server has started', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const open = () => new AbortController().signal;

  it('gives the first answer at once and does not speak of a start', async () => {
    const onWaking = vi.fn();
    await expect(askWhileWaking(async () => 'me', open(), onWaking)).resolves.toBe('me');
    expect(onWaking).not.toHaveBeenCalled();
  });

  it('asks again until the server answers, and says once that it starts', async () => {
    let asked = 0;
    const onWaking = vi.fn();
    const answer = askWhileWaking(
      async () => {
        asked += 1;
        if (asked < 4) throw timeout();
        return 'me';
      },
      open(),
      onWaking,
    );
    await vi.advanceTimersByTimeAsync(3 * WAKE_GAP_MS);
    await expect(answer).resolves.toBe('me');
    expect(asked).toBe(4);
    expect(onWaking).toHaveBeenCalledTimes(1);
  });

  it('gives up after the limit, with the last failure', async () => {
    let asked = 0;
    const answer = askWhileWaking(
      async () => {
        asked += 1;
        throw new Error(`[502] server error: try ${asked}`);
      },
      open(),
      () => {},
    );
    const failed = expect(answer).rejects.toThrow(/^\[502\] server error: try \d+$/);
    await vi.advanceTimersByTimeAsync(118_000);
    expect(asked).toBe(60);
    await vi.advanceTimersByTimeAsync(20_000);
    await failed;
    expect(asked).toBe(61);
  });

  it('stops at once at a failure that waiting does not repair', async () => {
    let asked = 0;
    const answer = askWhileWaking(
      async () => {
        asked += 1;
        throw asked === 1 ? timeout() : new Error('[401] missing or invalid bearer token');
      },
      open(),
      () => {},
    );
    const failed = expect(answer).rejects.toThrow('[401]');
    await vi.advanceTimersByTimeAsync(WAKE_GAP_MS);
    await failed;
    expect(asked).toBe(2);
  });

  it('asks no more after the page has stopped it', async () => {
    let asked = 0;
    const stop = new AbortController();
    const answer = askWhileWaking(
      async () => {
        asked += 1;
        throw timeout();
      },
      stop.signal,
      () => {},
    );
    const failed = expect(answer).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(WAKE_GAP_MS / 2);
    stop.abort();
    await vi.advanceTimersByTimeAsync(WAKE_LIMIT_MS);
    await failed;
    expect(asked).toBe(1);
  });
});
