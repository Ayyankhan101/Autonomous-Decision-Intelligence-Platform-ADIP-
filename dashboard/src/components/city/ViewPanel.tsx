/** The one panel of the 3D city: where to look, what to show, which incident or unit to go to. */
import { useId } from 'react';
import { ChevronDown, ChevronRight, Expand, Layers, Minus, Plus } from 'lucide-react';
import type { Zone } from '../../types/api';
import { INCIDENT_TYPE_LABEL } from '../ops/opsData';
import type { CityLayers, OpsQuality } from '../ops/opsStore';
import { TYPE_ICONS, UNIT_ICONS, zoneName } from './marks';
import type { PinModel, UnitModel } from './model';

const LAYER_NAMES: Record<keyof CityLayers, string> = {
  routes: 'Routes',
  traffic: 'Background traffic (illustrative)',
  trees: 'Trees',
  names: 'Place names',
};
const QUALITY_NAMES: Record<OpsQuality, string> = { low: 'Low, no shadows', medium: 'Medium', high: 'High' };

export interface ViewPanelProps {
  open: boolean;
  onToggle: () => void;
  /** The Presenter has its own full screen button. */
  fullscreenButton: boolean;
  fullscreen: boolean;
  onFullscreen: () => void;
  onZoom: (factor: number) => void;
  onWhole: () => void;
  onOld: () => void;
  layers: CityLayers;
  onLayer: (layer: keyof CityLayers) => void;
  incidents: PinModel[];
  onIncident: (pin: PinModel) => void;
  trips: UnitModel[];
  following: string | null;
  onFollow: (unit: UnitModel) => void;
  quality: OpsQuality;
  onQuality: (quality: OpsQuality) => void;
  /** The scene lowered the quality by itself, because this computer draws slowly. */
  qualityLowered: boolean;
  /** Even the lowest quality is slow: motion is drawn once a second. */
  crawl: boolean;
  /** The first data has arrived. Before that the lists are not empty, they are not there yet. */
  loaded: boolean;
  zoneFocus: Zone | null;
}

export function ViewPanel(props: ViewPanelProps) {
  const { open, layers, incidents, trips, following } = props;
  const body = useId();
  return (
    <section className="city-tools" aria-label="3D view controls">
      <div className="tools-bar">
        <button type="button" className="tools-h" aria-expanded={open} aria-controls={open ? body : undefined} onClick={props.onToggle}>
          {open ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
          <Layers size={14} aria-hidden /> View
        </button>
        <div className="tools-zoom" role="group" aria-label="Zoom">
          <button type="button" data-testid="ops-zoom-in" aria-label="Zoom in" onClick={() => props.onZoom(0.7)}>
            <Plus size={16} aria-hidden />
          </button>
          <button type="button" data-testid="ops-zoom-out" aria-label="Zoom out" onClick={() => props.onZoom(1.4)}>
            <Minus size={16} aria-hidden />
          </button>
          {props.fullscreenButton && (
            <button type="button" data-testid="ops-fullscreen" aria-label="Full screen" aria-pressed={props.fullscreen} onClick={props.onFullscreen}>
              <Expand size={15} aria-hidden />
            </button>
          )}
        </div>
      </div>
      {(props.qualityLowered || props.crawl) && (
        <p className="tools-note" role="status">
          {props.crawl ? 'This computer still draws slowly. Motion is limited to one frame a second.' : 'Quality was lowered because this computer draws slowly.'}
        </p>
      )}
      {open && (
        <div id={body} className="tools-b">
          <div className="tools-row">
            <button type="button" className="city-btn" data-testid="ops-reset-view" onClick={props.onWhole}>
              Whole city
            </button>
            <button type="button" className="city-btn" onClick={props.onOld}>
              Old city
            </button>
          </div>
          <fieldset>
            <legend>Show</legend>
            {(Object.keys(LAYER_NAMES) as (keyof CityLayers)[]).map((layer) => (
              <label key={layer}>
                <input type="checkbox" checked={layers[layer]} onChange={() => props.onLayer(layer)} /> {LAYER_NAMES[layer]}
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend>Open incidents</legend>
            {incidents.length === 0 && (
              <p>
                {!props.loaded
                  ? 'Waiting for data.'
                  : props.zoneFocus
                    ? `No open incident in ${zoneName(props.zoneFocus)} has a place on the map.`
                    : 'No open incident has a place on the map.'}
              </p>
            )}
            {incidents.map((pin) => {
              const Icon = TYPE_ICONS[pin.type];
              return (
                <button key={pin.id} type="button" className="pick" aria-pressed={pin.selected} onClick={() => props.onIncident(pin)}>
                  <Icon size={14} aria-hidden />
                  <span>
                    {INCIDENT_TYPE_LABEL[pin.type]}, {zoneName(pin.zone)}
                    <small>{pin.id}</small>
                  </span>
                </button>
              );
            })}
          </fieldset>
          <fieldset>
            <legend>Units on a trip</legend>
            {trips.length === 0 && <p>{props.loaded ? 'No unit is on a trip.' : 'Waiting for data.'}</p>}
            {trips.map((unit) => {
              const Icon = UNIT_ICONS[unit.type];
              const on = following === unit.id;
              return (
                <button key={unit.id} type="button" className="pick" aria-pressed={on} onClick={() => props.onFollow(unit)}>
                  <Icon size={14} aria-hidden />
                  <span>
                    {on ? 'Following' : 'Follow'} {unit.id.toUpperCase()}
                  </span>
                </button>
              );
            })}
          </fieldset>
          <label className="tools-quality">
            <span>Graphics quality</span>
            <select value={props.quality} onChange={(event) => props.onQuality(event.target.value as OpsQuality)}>
              {(Object.keys(QUALITY_NAMES) as OpsQuality[]).map((quality) => (
                <option key={quality} value={quality}>
                  {QUALITY_NAMES[quality]}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </section>
  );
}
