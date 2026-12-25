import { describe, expect, it, vi } from 'vitest';
import { guardZoomTransitionEnd, type ZoomEndTarget } from './leafletGuardCore';

// Mirrors Leaflet's map: the callback dereferences the map pane, which map.remove() deletes.
function fakeMapPrototype(): ZoomEndTarget & { _animatingZoom?: boolean } {
  return {
    _onZoomTransitionEnd(this: ZoomEndTarget) {
      if (!this._mapPane) throw new TypeError("Cannot read properties of undefined (reading '_leaflet_pos')");
    },
  };
}

describe('guardZoomTransitionEnd', () => {
  it('ignores the late zoom-transition timer once the map pane is gone', () => {
    const proto = fakeMapPrototype();
    const unguarded = Object.create(proto) as ZoomEndTarget;
    expect(() => unguarded._onZoomTransitionEnd?.()).toThrow(TypeError);

    guardZoomTransitionEnd(proto);
    expect(() => unguarded._onZoomTransitionEnd?.()).not.toThrow();
  });

  it('still runs the original callback while the map pane exists', () => {
    const calls = vi.fn();
    const proto: ZoomEndTarget = { _onZoomTransitionEnd: calls };
    guardZoomTransitionEnd(proto);
    const live = Object.create(proto) as ZoomEndTarget;
    live._mapPane = {};
    live._onZoomTransitionEnd?.();
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it('wraps only once', () => {
    const proto = fakeMapPrototype();
    guardZoomTransitionEnd(proto);
    const once = proto._onZoomTransitionEnd;
    guardZoomTransitionEnd(proto);
    expect(proto._onZoomTransitionEnd).toBe(once);
  });
});
