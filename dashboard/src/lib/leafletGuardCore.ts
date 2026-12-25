export type ZoomEndTarget = {
  _mapPane?: unknown;
  _onZoomTransitionEnd?: () => void;
  __jevcityGuarded?: boolean;
};

/**
 * Leaflet 1.9 starts a 250 ms timer when a zoom animation begins and `map.remove()`
 * never cancels it. If the map unmounts inside that window (for example the operator
 * switches from the 2D map to the 3D city right after a new incident is framed), the
 * timer fires on a removed map and throws
 * "Cannot read properties of undefined (reading '_leaflet_pos')".
 * Wrap the callback so it does nothing once the map pane is gone. Idempotent.
 */
export function guardZoomTransitionEnd(proto: ZoomEndTarget): void {
  const original = proto._onZoomTransitionEnd;
  if (!original || proto.__jevcityGuarded) return;
  proto._onZoomTransitionEnd = function guarded(this: ZoomEndTarget) {
    if (!this._mapPane) return;
    original.call(this);
  };
  proto.__jevcityGuarded = true;
}
