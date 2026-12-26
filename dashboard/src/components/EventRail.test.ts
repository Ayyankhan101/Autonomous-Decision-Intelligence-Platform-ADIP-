import { createElement, type ContextType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RouteControls } from './EventRail';
import { JourneyContext } from './ops/journeys';

const render = (running: boolean) =>
  renderToStaticMarkup(
    createElement(
      JourneyContext.Provider,
      {
        value: {
          execution: null,
          loading: false,
          active: false,
          playing: false,
          running,
          journeys: new Map([['fire-01', { id: 'fire-01', incident: 'inc-1', reason: 'assigned', track: {} }]]),
        } as unknown as ContextType<typeof JourneyContext>,
      },
      createElement(RouteControls),
    ),
  );

describe('the route preview', () => {
  // With mock feeds the header starts the clock and travel together, and real trips then replace the preview.
  it('shows no dead button while the clock is paused, but keeps the list of routes', () => {
    expect(render(false)).not.toContain('Play route preview');
    expect(render(false)).toContain('Route illustrations');
  });

  it('can be played while the clock runs without simulated travel, as with live feeds', () => {
    expect(render(true)).toContain('<button>Play route preview</button>');
  });
});
