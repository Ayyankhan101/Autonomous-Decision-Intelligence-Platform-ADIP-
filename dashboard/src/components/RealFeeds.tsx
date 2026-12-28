import { Cloud, Mountain, Satellite, TriangleAlert, Waves, Wind } from 'lucide-react';
import { clockTime } from '../lib/time';
import { webUrl } from '../lib/webUrl';
import type { FeedsResponse } from '../types/api';
import { Badge, Panel } from './parts';

const link = (href: string, name: string) => (
  <a href={href} target="_blank" rel="noopener noreferrer">
    {name}
  </a>
);
/** Open-Meteo asks for its name with a link, the licence, and the name of the data behind it. */
const openMeteo = (data?: string, href = '') => (
  <>
    {link('https://open-meteo.com/', 'Open-Meteo.com')} ({link('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0')})
    {data && <>, data: {link(href, data)}</>}
  </>
);
const words = (text?: string | null) => (text ? text[0].toUpperCase() + text.slice(1).replaceAll('_', ' ') : '');
const flow = (value: number) => `${value.toFixed(1)} m³/s`;

/** The sources in reading order. `none` is what a check without a result means. */
const SOURCES = [
  { name: 'weather', title: 'Weather', icon: Cloud, credit: openMeteo() },
  { name: 'air_quality', title: 'Air quality', icon: Wind, credit: openMeteo('CAMS ENSEMBLE', 'https://atmosphere.copernicus.eu/') },
  { name: 'flood_forecast', title: 'River flow forecast', icon: Waves, credit: openMeteo('GloFAS', 'https://global-flood.emergency.copernicus.eu/') },
  { name: 'seismic', title: 'Earthquakes', icon: Mountain, credit: link('https://earthquake.usgs.gov/', 'USGS'), none: 'No earthquake of magnitude 4 or more near Peshawar in the last day.' },
  { name: 'gdacs', title: 'Disaster alerts', icon: TriangleAlert, credit: link('https://www.gdacs.org/', 'GDACS'), none: 'No current orange or red flood or earthquake alert within 300 km of Peshawar.' },
  { name: 'eonet', title: 'Natural events', icon: Satellite, credit: link('https://eonet.gsfc.nasa.gov/', 'NASA EONET'), none: 'No open natural event in the region.' },
];

/** The value of a source and what it means, or null when its last answer has no usable reading. */
function reading({ weather, air_quality: air, river }: FeedsResponse, name: string): [string, string] | null {
  if (name === 'weather') {
    return weather?.temperature_c == null
      ? null
      : [`${weather.temperature_c} °C`, `${words(weather.summary)}. Wind ${weather.wind_speed_kmh} km/h, rain ${weather.precipitation_mm} mm.`];
  }
  if (name === 'air_quality') {
    return air ? [String(air.us_aqi), `${words(air.summary)} (US index). PM2.5 ${air.pm2_5} µg/m³, PM10 ${air.pm10} µg/m³.`] : null;
  }
  return river?.length
    ? [
        flow(river[0].discharge_m3s),
        `On ${river[0].day}, in one 5 km model cell near Peshawar. ${river.length > 1 ? `Next days: ${river.slice(1).map((day) => flow(day.discharge_m3s)).join(', ')}. ` : ''}Not a flood report.`,
      ]
    : null;
}

/** What the real public sources say about Peshawar now. Information only: nothing here reaches the cases. */
export function RealFeeds({ feeds }: { feeds: FeedsResponse }) {
  return (
    <Panel
      className="real-feeds"
      title="Real feeds for Peshawar"
      note="Live data from real public sources, for information only. It never creates a case and never changes a decision. Weather, air quality and river flow come from models. They are not measurements."
    >
      <ul>
        {SOURCES.map(({ name, title, icon: Icon, credit, none }) => {
          const status = feeds.feeds.find((feed) => feed.name === name);
          if (!status) return null;
          const found = feeds.advisories.filter((item) => item.source === name && !item.stale);
          const value = none ? ([found.length ? `${found.length} now` : 'None now', found.length ? '' : none] as const) : reading(feeds, name);
          const answered = status.ok && value;
          return (
            <li key={name}>
              <h3>
                <Icon size={16} aria-hidden /> {title}
                {answered ? <Badge tone="green">Live source</Badge> : <Badge tone={status.last_poll || status.consecutive_failures ? 'amber' : 'grey'}>No data</Badge>}
              </h3>
              {answered ? (
                <>
                  <strong>{value[0]}</strong>
                  {value[1] && <p>{value[1]}</p>}
                  {none &&
                    found.map((item, index) => {
                      const href = webUrl(item.url);
                      return <p key={index}>{href ? link(href, item.title) : item.title}</p>;
                    })}
                </>
              ) : (
                <p>{status.last_poll || status.consecutive_failures ? 'Not available now. The server asks again by itself.' : 'Waiting for the first check.'}</p>
              )}
              <small>
                {status.last_poll && `${answered ? 'Checked' : 'Last answer'} at ${clockTime(status.last_poll)}. `}
                Source: {credit}
              </small>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
