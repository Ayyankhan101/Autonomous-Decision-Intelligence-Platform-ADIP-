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

  /** Starts a request that never gets an answer. `limit` stands for the time limit of the request. */
  function start(signal?: AbortSignal) {
    const limit = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(limit.signal);
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_, fail) => init.signal?.addEventListener('abort', () => fail(stopped()))));
    const failure = fetchJson('/api/auth/me', { signal }).catch((why: unknown) => why);
    return { failure, limit };
  }

  it('fails as a timeout in every browser', async () => {
    const { failure, limit } = start(new AbortController().signal);
    limit.abort(new DOMException('x', 'TimeoutError'));
    expect(await failure).toMatchObject({ name: 'TimeoutError' });
  });

  it('is no timeout when the page itself stopped the request', async () => {
    const page = new AbortController();
    const { failure } = start(page.signal);
    page.abort();
    expect(await failure).toMatchObject({ name: 'AbortError', message: 'Fetch is aborted' });
  });
});
