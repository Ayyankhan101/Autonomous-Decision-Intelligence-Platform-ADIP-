import { useEffect } from 'react';

/**
 * Pins, vehicles and labels are HTML overlays beside the WebGL canvas, so a wheel
 * event over one of them never reaches the camera controls: zoom silently died
 * whenever the cursor rested on a marker. Forward those wheel events to the canvas.
 * Only events that start inside the overlay host are forwarded, so scrolling the
 * HUD panels keeps working.
 */
export function useForwardBeaconWheel(host: HTMLElement | null): void {
  useEffect(() => {
    const viewport = host?.parentElement;
    if (!host || !viewport) return;
    const forward = (event: WheelEvent) => {
      if (!(event.target instanceof Node) || !host.contains(event.target)) return;
      const canvas = viewport.querySelector('canvas');
      if (!canvas) return;
      event.preventDefault();
      canvas.dispatchEvent(
        new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          clientX: event.clientX,
          clientY: event.clientY,
          deltaX: event.deltaX,
          deltaY: event.deltaY,
          deltaMode: event.deltaMode,
          ctrlKey: event.ctrlKey,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
          metaKey: event.metaKey,
        }),
      );
    };
    // passive:false is required to call preventDefault and stop the page scrolling
    viewport.addEventListener('wheel', forward, { passive: false });
    return () => viewport.removeEventListener('wheel', forward);
  }, [host]);
}
