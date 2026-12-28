import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveErrorMessage } from '../lib/resolveIncident';
import { api, fetchJson } from './api';

function stubFetch(response: Response) {
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('api.resolveIncident', () => {
  it('POSTs operator_id and reason to the incident resolve route', async () => {
    const fetchMock = stubFetch(
      json({ incident_id: 'INC 1', lifecycle: 'resolved', released_resource_ids: ['AMB-01'] }),
    );

    const result = await api.resolveIncident('INC 1', {
      operator_id: 'op-1',
      reason: 'Scene cleared',
    });

    expect(result).toEqual({
      incident_id: 'INC 1',
      lifecycle: 'resolved',
      released_resource_ids: ['AMB-01'],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/incidents/INC%201/resolve');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ operator_id: 'op-1', reason: 'Scene cleared' });
  });

  it.each([
    [409, { detail: 'incident INC-1 is already resolved' }, 'Incident is already resolved.'],
    [503, { detail: 'audit write failed' }, 'Audit write failed, nothing changed.'],
    [
      422,
      { detail: [{ loc: ['body', 'reason'], msg: 'String should have at least 1 character' }] },
      'Operator ID (max 120 characters) and reason (max 1000 characters) are both required.',
    ],
    [404, { detail: 'unknown incident INC-9' }, '[404] not found: unknown incident INC-9'],
  ])('rejects on HTTP %i and maps to a readable message', async (status, body, expected) => {
    stubFetch(json(body, status));

    const failure = await api
      .resolveIncident('INC-1', { operator_id: 'op-1', reason: 'x' })
      .then(
        () => null,
        (err: unknown) => err,
      );

    expect(failure).toBeInstanceOf(Error);
    expect(resolveErrorMessage(failure)).toBe(expected);
  });
});

describe('a request that takes too long', () => {
  // Safari, and Chrome before 124, reject with this for every stopped request, whatever stopped it.
  const stopped = () => new DOMException('Fetch is aborted', 'AbortError');

  /** Starts a request that never gets an answer, with a time limit of `limitMs`. */
  function start(signal: AbortSignal | undefined, limitMs: number) {
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_, fail) => {
      if (init.signal?.aborted) fail(stopped());
      init.signal?.addEventListener('abort', () => fail(stopped()));
    }));
    return fetchJson('/api/auth/me', { signal }, limitMs).catch((why: unknown) => why);
  }

  it('fails as a timeout in every browser', async () => {
    expect(await start(new AbortController().signal, 10)).toMatchObject({ name: 'TimeoutError' });
    expect(await start(undefined, 10)).toMatchObject({ name: 'TimeoutError' });
  });

  it('is no timeout when the page itself stopped the request', async () => {
    const page = new AbortController();
    const failure = start(page.signal, 5000);
    page.abort();
    expect(await failure).toMatchObject({ name: 'AbortError', message: 'Fetch is aborted' });
    expect(await start(page.signal, 5000)).toMatchObject({ name: 'AbortError' }); // stopped before it began
  });

  it('has the limit until the whole answer is here', async () => {
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => ({
      ok: true, status: 200, json: () => new Promise((_, fail) => init.signal?.addEventListener('abort', () => fail(stopped()))),
    }));
    expect(await fetchJson('/api/dashboard', undefined, 10).catch((why: unknown) => why)).toMatchObject({ name: 'TimeoutError' });
  });
});

describe('an older phone', () => {
  it('needs no AbortSignal.any (Safari 17.4, Chrome 116) and no AbortSignal.timeout', async () => {
    const { any, timeout } = AbortSignal;
    Object.assign(AbortSignal, { any: undefined, timeout: undefined });
    try {
      stubFetch(json({ user: null }));
      expect(await fetchJson('/api/auth/me', { signal: new AbortController().signal })).toEqual({ user: null });
    } finally {
      Object.assign(AbortSignal, { any, timeout });
    }
  });
});
