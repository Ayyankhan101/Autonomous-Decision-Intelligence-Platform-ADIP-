import { describe, expect, it } from 'vitest';
import type { IncidentRecord } from '../types/api';
import { adviceSource, adviserLine, adviserStatusWord, capability, visionStatusFor, worstLevel } from './engine';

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

describe('what a user may be told about an AI capability', () => {
  it.each([
    ['laya', 'live', 'ok', true, 'ok', 'Available'],
    ['laya', 'live', null, true, 'off', 'Not confirmed yet'],
    ['laya', 'live', 'timeout', true, 'warn', 'Not responding correctly'],
    ['laya', 'live', 'invalid_response', true, 'warn', 'Not responding correctly'],
    ['laya', 'mock', null, true, 'off', 'Demonstration only'],
    ['laya', 'mock', 'ok', true, 'off', 'Demonstration only'],
    ['laya', 'mock', 'timeout', true, 'warn', 'Demonstration only, last answer failed'],
    // The backend fills the store of Laya with demonstration answers.
    ['laya', 'cache', 'ok', true, 'off', 'Demonstration only'],
    // The store for images holds answers of the real model.
    ['vision', 'cache', 'ok', true, 'ok', 'Available'],
    ['vision', 'cache', null, true, 'off', 'Not confirmed yet'],
    ['vision', 'live', 'unavailable', true, 'warn', 'Not responding correctly'],
    ['vision', 'mock', 'ok', true, 'off', 'Demonstration only'],
    ['laya', 'a_new_mode', 'ok', true, 'off', 'Demonstration only'],
    ['laya', 'live', 'ok', false, 'off', 'Not confirmed, backend offline'],
  ] as const)('%s, mode %s, last answer %s, online %s: %s', (engine, mode, status, online, level, text) => {
    expect(capability(engine, mode, status, online)).toEqual({ level, text });
  });

  it('puts a problem before anything unconfirmed, and says ok only when all are ok', () => {
    expect(worstLevel(['ok', 'off', 'warn'])).toBe('warn');
    expect(worstLevel(['ok', 'off'])).toBe('off');
    expect(worstLevel(['ok', 'ok'])).toBe('ok');
  });
});

describe('who gave the advice on a record', () => {
  const laya = (device: string, status = 'ok') => ({ status, device, latency_ms: 2140 }) as Parameters<typeof adviceSource>[0];

  it('reads it from the record and not from the mode that is on now', () => {
    expect(adviceSource(laya('aws-lambda-cpu'), 'mock')).toBe('The real Laya model on AWS gave this answer in 2.1 seconds.');
    expect(adviceSource(laya('simulated'), 'live')).toContain('no model ran');
    expect(adviceSource(laya('aws-lambda-cpu', 'timeout'), 'live')).toBe('The real Laya model on AWS gave no answer.');
  });

  it('does not guess for a record from before the source was written down', () => {
    expect(adviceSource(laya('mps'), 'mock')).toContain('The record does not say which mode gave this answer.');
    expect(adviceSource(laya('mps'), 'live')).toBe('');
    expect(adviceSource(null, 'mock')).toBe('');
  });
});
