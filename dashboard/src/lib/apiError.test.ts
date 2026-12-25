import { describe, expect, it } from 'vitest';
import { formatApiDetail } from './apiError';

describe('formatApiDetail', () => {
  it('passes a plain string through', () => {
    expect(formatApiDetail('Incident inc-00001 is already resolved.', 'x')).toBe(
      'Incident inc-00001 is already resolved.',
    );
  });

  it('turns a FastAPI validation list into readable text, not [object Object]', () => {
    const detail = [
      { loc: ['body', 'reason'], msg: 'String should have at most 1000 characters', type: 'string_too_long' },
      { loc: ['body', 'operator_id'], msg: 'Field required', type: 'missing' },
    ];
    expect(formatApiDetail(detail, 'x')).toBe(
      'reason: String should have at most 1000 characters; operator_id: Field required',
    );
  });

  it('keeps a message that has no location', () => {
    expect(formatApiDetail([{ msg: 'Value error' }], 'x')).toBe('Value error');
  });

  it('uses the fallback when there is nothing readable', () => {
    expect(formatApiDetail(undefined, '{"a":1}')).toBe('{"a":1}');
    expect(formatApiDetail([], 'fallback')).toBe('fallback');
    expect(formatApiDetail({ nested: true }, 'fallback')).toBe('fallback');
  });
});
