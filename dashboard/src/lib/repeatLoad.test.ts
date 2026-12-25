import { describe, expect, it } from 'vitest';
import { repeatLoad } from './repeatLoad';

/** A request that the test answers by hand. */
function requests() {
  const open: { signal: AbortSignal; answer: (value: string) => void; fail: (why: Error) => void }[] = [];
  const load = (signal: AbortSignal) => new Promise<string>((answer, fail) => open.push({ signal, answer, fail }));
  return { open, load };
}
const settle = () => new Promise((resolve) => setTimeout(resolve));

function start() {
  const { open, load } = requests();
  const seen: string[] = [];
  const loader = repeatLoad(load, (data) => seen.push(data), (failure) => seen.push('failed: ' + (failure as Error).message));
  return { open, seen, loader };
}

describe('a load that is asked for again', () => {
  it('lets a running request finish, then loads once more however often it was asked', async () => {
    const { open, seen, loader } = start();
    loader.again();
    loader.again();
    loader.again();
    expect(open).toHaveLength(1);
    expect(open[0].signal.aborted).toBe(false);
    open[0].answer('first');
    await settle();
    expect(seen).toEqual(['first']);
    expect(open).toHaveLength(2);
    open[1].answer('second');
    await settle();
    expect(seen).toEqual(['first', 'second']);
    expect(open).toHaveLength(2);
  });

  it('loads at once when nothing is running', async () => {
    const { open, loader } = start();
    open[0].answer('first');
    await settle();
    loader.again();
    expect(open).toHaveLength(2);
  });

  it('also loads again after a request that failed', async () => {
    const { open, seen, loader } = start();
    loader.again();
    open[0].fail(new Error('no answer'));
    await settle();
    expect(seen).toEqual(['failed: no answer']);
    expect(open).toHaveLength(2);
  });

  it('reports nothing and asks nothing after it was stopped', async () => {
    const { open, seen, loader } = start();
    loader.again();
    loader.stop();
    expect(open[0].signal.aborted).toBe(true);
    open[0].answer('late');
    await settle();
    loader.again();
    expect(seen).toEqual([]);
    expect(open).toHaveLength(1);
  });
});
