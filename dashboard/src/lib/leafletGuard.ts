import L from 'leaflet';
import { guardZoomTransitionEnd, type ZoomEndTarget } from './leafletGuardCore';

// Side-effect module: import once where a Leaflet map is mounted.
guardZoomTransitionEnd(L.Map.prototype as unknown as ZoomEndTarget);
