import { describe, expect, it } from 'vitest';
import type { IncidentRecord } from '../types/api';
import { adviserLine, adviserStatusWord, visionStatusFor } from './engine';

describe('what the screen says about the Laya mode that is selected now', () => {
  it('does not say that a live model answered when nothing has answered since the switch', () => {
    // After a switch the server sends no status until the next decision.
    expect(adviserLine('live', null)).toEqual({ level: 'off', text: 'Live mode selected. No answer from it yet.' });
    expect(adviserLine('live', undefined).level).toBe('off');
  });

  it('says the same for the other modes', () => {
    expect(adviserLine('cache', null).text).toBe('Cached mode selected. No answer from it yet.');
    expect(adviserLine('mock', null).text).toBe('Mock mode selected. No answer from it yet.');
  });

  it('names the last answer when the mode has given one', () => {
    expect(adviserLine('live', 'ok')).toEqual({ level: 'ok', text: 'Live model. Last answer: ok.' });
    expect(adviserLine('mock', 'ok')).toEqual({ level: 'off', text: 'Mock answers, not a live model. Last answer: ok.' });
    expect(adviserLine('cache', 'ok').text).toBe('Stored answers. Last answer: ok.');
  });

  it('warns when the last answer was not usable', () => {
    expect(adviserLine('live', 'invalid_response')).toEqual({ level: 'warn', text: 'Live model. Last answer: invalid response.' });
  });

  it('gives the short word of the header and Settings', () => {
    expect(adviserStatusWord(null)).toBe('no answer yet');
    expect(adviserStatusWord(undefined)).toBe('no answer yet');
    expect(adviserStatusWord('timeout')).toBe('timeout');
    expect(adviserStatusWord('invalid_response')).toBe('invalid response');
  });
});

describe('the status of the image analysis', () => {
  const seen = (mode: 'mock' | 'live', status: string) => ({ vision: { facts: { mode, status } } }) as unknown as IncidentRecord;

  it('uses only an answer of the mode that is selected now', () => {
    const incidents = [seen('mock', 'ok')];
    expect(visionStatusFor(incidents, 'live')).toBeNull();
    expect(visionStatusFor(incidents, 'mock')).toBe('ok');
  });

  it('takes the newest answer of that mode', () => {
    const incidents = [seen('live', 'unavailable'), seen('mock', 'ok'), seen('live', 'ok')];
    expect(visionStatusFor(incidents, 'live')).toBe('ok');
    expect(visionStatusFor([], 'live')).toBeNull();
    expect(visionStatusFor(incidents, undefined)).toBeNull();
  });
});
