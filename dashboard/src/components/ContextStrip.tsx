import { useEffect, useState } from 'react';
import type React from 'react';
import { AlertTriangle, Cloud, ExternalLink, Info } from 'lucide-react';
import type { FeedsResponse } from '../types/api';

interface ContextStripProps {
  feeds: FeedsResponse | null;
}

function advisoryUrl(value?: string | null): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch {
    return undefined;
  }
}

/** The time of a feed answer in UTC, like every other time on screen. */
function retrievedAt(value: string): string {
  const iso = new Date(Date.parse(value)).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
}

const CREDIT_LINK = { target: '_blank', rel: 'noopener noreferrer', className: 'underline hover:text-slate-300' } as const;

function weatherLabel(tempC: number | null | undefined): string {
  if (tempC == null) return '—';
  return `${tempC}°C`;
}

export const ContextStrip: React.FC<ContextStripProps> = ({ feeds }) => {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    if (feeds?.mode !== 'live') return;
    let timer: number | undefined;
    const updateClock = () => {
      const current = Date.now();
      setNow(current);
      const nextExpiry = feeds.advisories.reduce((next, item) => {
        const expiry = Date.parse(item.stale_at ?? '');
        return !item.stale && expiry > current ? Math.min(next, expiry) : next;
      }, Infinity);
      if (Number.isFinite(nextExpiry)) {
        timer = window.setTimeout(updateClock, Math.min(nextExpiry - current, 2_147_483_647));
      }
    };
    updateClock();
    return () => window.clearTimeout(timer);
  }, [feeds]);

  if (!feeds || feeds.mode !== 'live') return null;

  const weather = feeds.weather;
  const gdacs = feeds.feeds.find((f) => f.name === 'gdacs');
  const gdelt = feeds.feeds.find((f) => f.name === 'gdelt');
  const gdeltFailed = gdelt != null && !gdelt.ok && gdelt.consecutive_failures > 0;
  const gdeltEmpty = gdelt?.ok && gdelt.events_last_poll === 0;
  const reliefwebUnconfigured = feeds.feeds.some((f) => f.name === 'reliefweb' && f.detail === 'not_configured');
  // One headline per news source, but every GDACS alert: a flood must not hide behind a quake.
  const advisories = feeds.advisories.filter((item, index, all) =>
    item.source === 'gdacs' || all.findIndex((other) => other.source === item.source) === index
  );

  const shownGdelt = advisories.some((item) => item.source === 'gdelt');
  const hasAny = weather || gdacs?.ok || gdeltFailed || gdeltEmpty || reliefwebUnconfigured || advisories.length;
  if (!hasAny) {
    return (
      <div className="bg-slate-900/60 border border-slate-800/80 rounded-xl px-3 py-2 text-xs text-slate-500 font-mono flex items-center gap-2">
        <Info className="w-3.5 h-3.5 text-slate-600" />
        <span>Awaiting live feed data…</span>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-2 text-xs font-mono">
      {/* Weather chip */}
      <div className="flex items-center gap-1.5 bg-slate-900/80 border border-slate-800 rounded-md px-2.5 py-1 text-slate-300">
        <Cloud className="w-3.5 h-3.5 text-cyan-400" />
        <span>{weatherLabel(weather?.temperature_c)}</span>
        {weather?.precipitation_mm != null && weather.precipitation_mm > 0 && (
          <span className="text-cyan-400">· {weather.precipitation_mm}mm</span>
        )}
        {weather?.flood_risk && (
          <span className="px-1.5 py-0.5 bg-rose-500/20 text-rose-300 border border-rose-500/40 rounded text-xs">
            FLOOD RISK
          </span>
        )}
      </div>

      {/* GDACS alert chip */}
      {gdacs && (
        <div
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 border ${
            gdacs.ok
              ? 'bg-slate-900/80 border-slate-800 text-slate-300'
              : 'bg-amber-950/60 border-amber-500/40 text-amber-200'
          }`}
          title={gdacs.detail || undefined}
        >
          {gdacs.ok ? (
            <Info className="w-3.5 h-3.5 text-cyan-400" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
          )}
          <span className="uppercase tracking-wider">GDACS</span>
          {gdacs.ok ? (
            <span>· {gdacs.events_last_poll} alert{gdacs.events_last_poll === 1 ? '' : 's'} in the last check</span>
          ) : (
            <span>· unavailable</span>
          )}
        </div>
      )}

      {gdeltFailed && (
        <span className="flex items-center gap-1.5 rounded-md px-2.5 py-1 border bg-amber-950/60 border-amber-500/40 text-amber-200">
          <AlertTriangle className="w-3.5 h-3.5" />
          GDELT · unavailable
        </span>
      )}
      {gdeltEmpty && <span>GDELT · no regional matches</span>}
      {reliefwebUnconfigured && <span>ReliefWeb · not configured</span>}

      {advisories.map((item, index) => {
        const href = advisoryUrl(item.url);
        const stale = item.stale || now == null || !item.stale_at || !(Date.parse(item.stale_at) > now);
        return (
          <a
            key={`${item.source || 'context'}-${index}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 bg-slate-900/80 border border-slate-800 rounded-md px-2.5 py-1 text-slate-400 hover:text-slate-200 hover:border-slate-700 transition-colors"
          >
            <Info className="w-3.5 h-3.5 text-blue-400" />
            <span>{item.source?.toUpperCase()}</span>
            {stale && <strong className="text-amber-300">Stale · cached</strong>}
            {item.retrieved_at && Number.isFinite(Date.parse(item.retrieved_at)) && (
              <time dateTime={item.retrieved_at}>Retrieved {retrievedAt(item.retrieved_at)}</time>
            )}
            <span className="max-w-[300px] truncate">{item.title}</span>
            {href && <ExternalLink className="w-3 h-3" />}
          </a>
        );
      })}

      {/* Open-Meteo asks for this credit (CC BY 4.0). GDELT asks to be cited with a link. */}
      {(weather || shownGdelt) && (
        <p className="w-full text-slate-500" data-testid="feed-credits">
          {weather && (
            <span>
              Weather data by{' '}
              <a href="https://open-meteo.com/" {...CREDIT_LINK}>
                Open-Meteo.com
              </a>{' '}
              (
              <a href="https://creativecommons.org/licenses/by/4.0/" {...CREDIT_LINK}>
                CC BY 4.0
              </a>
              ).{' '}
            </span>
          )}
          {shownGdelt && (
            <span>
              News data:{' '}
              <a href="https://www.gdeltproject.org/" {...CREDIT_LINK}>
                the GDELT Project
              </a>
              .
            </span>
          )}
        </p>
      )}
    </div>
  );
};
