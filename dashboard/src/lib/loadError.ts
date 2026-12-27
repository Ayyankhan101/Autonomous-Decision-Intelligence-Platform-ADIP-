import { ThrottledError } from '../services/api';

/** A failed request in plain words. `fetchJson` puts the HTTP status in brackets before the text. */
export function loadError(failure: unknown): string {
  if (failure instanceof ThrottledError) return `The backend is busy. Try again in ${Math.ceil(failure.retryAfterMs / 1000)} seconds.`;
  if (failure instanceof DOMException && failure.name === 'TimeoutError') return 'The backend did not answer in time.';
  if (failure instanceof TypeError) return 'The backend cannot be reached.';
  const text = failure instanceof Error ? failure.message : String(failure);
  const [, status, detail] = /^\[(\d{3})\] (?:server error: |not found: )?(.*)$/s.exec(text) ?? [];
  if (status === '401') return 'You are signed out. Sign in and try again.';
  if (status === '403') return 'Your role does not allow this.';
  if (status === '404') return 'This record does not exist.';
  if (status?.startsWith('5')) return detail ? `The backend reported an error: ${detail}` : 'The backend reported an error.';
  return detail ?? text;
}
