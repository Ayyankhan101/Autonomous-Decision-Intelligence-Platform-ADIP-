import { describe, expect, it } from 'vitest';
import { CRAWL_MS, SLOW_MS, SLOW_RUN, frameGap, judgeFrame, newPerf } from './perf';

const feed = (frames: number[], quality: 'low' | 'medium' | 'high', mayLower = true) => {
  const state = newPerf();
  let now = quality;
  const lowered: string[] = [];
  for (const ms of frames) {
    const r = judgeFrame(state, ms, now, mayLower);
    if (r.lower) {
      lowered.push(r.lower);
      now = r.lower;
    }
  }
  return { state, quality: now, lowered };
};

describe('a computer that draws slowly', () => {
  it('keeps the quality while frames are quick, also with a hitch now and then', () => {
    const quick = feed([16, 16, 40, 16, 300, 16, 300, 300, 16, 16], 'high');
    expect(quick.quality).toBe('high');
    expect(quick.lowered).toEqual([]);
  });

  it('goes down one step after a few slow frames in a row', () => {
    const r = feed(Array(SLOW_RUN).fill(SLOW_MS + 1), 'high');
    expect(r.lowered).toEqual(['medium']);
    expect(feed(Array(SLOW_RUN).fill(400), 'medium').lowered).toEqual(['low']);
  });

  it('does not count a frame of exactly the limit as slow', () => {
    expect(feed(Array(10).fill(SLOW_MS), 'high').lowered).toEqual([]);
  });

  it('steps down again if it stays slow, and stops at low', () => {
    const r = feed(Array(SLOW_RUN * 3).fill(500), 'high');
    expect(r.lowered).toEqual(['medium', 'low']);
    expect(r.quality).toBe('low');
  });

  it('takes a frame of a second or more as enough on its own, for software drawing', () => {
    expect(feed([1200], 'high').lowered).toEqual(['medium']);
  });

  it('keeps a quality that the person chose', () => {
    const r = feed(Array(20).fill(900), 'high', false);
    expect(r.lowered).toEqual([]);
    expect(r.quality).toBe('high');
  });

  it('limits decorative motion to one frame a second only when low is still slow', () => {
    expect(feed(Array(SLOW_RUN).fill(900), 'medium').state.crawl).toBe(false); // it goes down first
    expect(feed(Array(SLOW_RUN).fill(900), 'low').state.crawl).toBe(true);
    // also when the person chose low
    expect(feed(Array(SLOW_RUN).fill(900), 'low', false).state.crawl).toBe(true);
    expect(feed([16, 16, 16], 'low').state.crawl).toBe(false);
  });

  it('allows a frame every 32 ms normally, once a second in crawl mode, and never delays the camera', () => {
    expect(frameGap(false, false)).toBe(32);
    expect(frameGap(true, false)).toBe(CRAWL_MS);
    expect(CRAWL_MS).toBe(1000);
    expect(frameGap(true, true)).toBe(32);
  });
});
