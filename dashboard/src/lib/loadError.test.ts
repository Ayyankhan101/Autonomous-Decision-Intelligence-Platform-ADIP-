import { describe, expect, it } from 'vitest';
import { ThrottledError } from '../services/api';
import { loadError } from './loadError';

describe('why something could not be loaded', () => {
  it('says how long to wait when the request limit is reached', () => {
    expect(loadError(new ThrottledError(4200))).toBe('The backend is busy. Try again in 5 seconds.');
  });

  it('tells a missing backend from a slow one', () => {
    expect(loadError(new TypeError('Failed to fetch'))).toBe('The backend cannot be reached.');
    expect(loadError(new DOMException('x', 'TimeoutError'))).toBe('The backend did not answer in time.');
  });

  it('explains the usual refusals and keeps the text of any other', () => {
    expect(loadError(new Error('[401] sign in first'))).toBe('You are signed out. Sign in and try again.');
    expect(loadError(new Error('[403] role auditor may not decide'))).toBe('Your role does not allow this.');
    expect(loadError(new Error('[404] not found: x'))).toBe('This record does not exist.');
    expect(loadError(new Error('[422] from: invalid date'))).toBe('from: invalid date');
    expect(loadError(new Error('[500] server error: boom'))).toBe('The backend reported an error: boom');
    expect(loadError(new Error('[502] server error: '))).toBe('The backend reported an error.');
    expect(loadError('odd')).toBe('odd');
  });
});
