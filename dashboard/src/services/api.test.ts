import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveErrorMessage } from '../lib/resolveIncident';
import { api } from './api';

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
