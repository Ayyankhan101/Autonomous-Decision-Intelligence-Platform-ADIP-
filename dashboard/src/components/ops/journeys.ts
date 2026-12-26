import type { ExecutionSnapshot } from '../../types/api';
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { api, type RoutePreview } from '../../services/api';
import { latestDecisionByIncident } from '../../lib/decisions';
import { entityPos, projectLL, type OpsSnapshot } from './opsData';
import { finalize, pointAlong, streetPreview, type Pt } from './opsRouter';

export function assignments(snapshot: OpsSnapshot) {
  const latest = latestDecisionByIncident(
    snapshot.decisions.filter((d) => !d.dry_run),
  );
  return snapshot.resources.flatMap((r) => {
    const i = snapshot.incidents.find(
      (i) => i.incident_id === r.assigned_incident_id,
    );
    const d = i && latest.get(i.incident_id);
    if (
      !i ||
      !d ||
      i.lifecycle === 'resolved' ||
      !['assigned', 'busy'].includes(r.status) ||
      !['AUTO_APPROVED', 'OVERRIDE_ACTIVE', 'MODEL_DEGRADED'].includes(
        d.state,
      ) ||
      !i.assigned_resource_ids.includes(r.resource_id) ||
      !d.assigned_resource_ids.includes(r.resource_id)
    )
      return [];
    return [
      {
        id: r.resource_id,
        incident: i.incident_id,
        decision: d.decision_id,
        start: d.decision_time_simulated,
        from: entityPos(r.lat, r.lon, r.zone, r.resource_id, 0.006),
        to: entityPos(i.lat, i.lon, i.zone, i.incident_id),
        mock: snapshot.state?.feed_mode === 'mock',
      },
    ];
  });
}
type Assignment = ReturnType<typeof assignments>[number];
export function routeProgress(
  start: string,
  clock: string,
  duration: number | null,
) {
  const elapsed = (Date.parse(clock) - Date.parse(start)) / 1000;
  return duration && duration > 0 && Number.isFinite(elapsed)
    ? Math.min(1, Math.max(0, elapsed / duration))
    : null;
}
function prepare(a: Assignment, r?: RoutePreview) {
  const coords = r?.status === 'ok' ? r.geometry?.coordinates : null;
  const points =
    coords?.map(([lon, lat]) => {
      const [x, z] = projectLL(lat, lon);
      return { x, z };
    }) ??
    (a.mock && r?.reason === 'Road routing provider is not configured'
      ? streetPreview(a.from, a.to)
      : null);
  const track = points && finalize(points);
  return {
    ...a,
    track: track && track.total > 0 ? track : null,
    source: coords ? 'OSRM' : 'Street sketch',
    duration: r?.duration_s ?? null,
    distance: r?.distance_m ?? null,
    reason: r?.reason ?? (!r ? 'Route request failed' : null),
  };
}
type Route = ReturnType<typeof prepare>;
/** One way to an incident, with the simulated traffic on each part of it: 0 free, 1 slow, 2 heavy. */
export interface Way {
  points: Pt[];
  traffic: number[];
  seconds: number;
}
export type Journey = Route & {
  progress: number | null;
  point: ReturnType<typeof pointAlong> | null;
  /** Only for a trip of the simulation: the traffic on the track, the seconds of the whole track, and the ways not taken. */
  traffic?: number[];
  whole?: number | null;
  others?: Way[];
};
function project([lat, lon]: [number, number]) {
  const [x, z] = projectLL(lat, lon);
  return { x, z };
}

// Both renderers receive exactly the same server sample, including idle stations.
// No extrapolation beyond confirmed progress, and no fallback for a failed route.
export function executionJourneys(snapshot: ExecutionSnapshot) {
  const trips = new Map<string, Journey>();
  for (const unit of snapshot.units) {
    const track = finalize(unit.route.map(project));
    const point = {
      ...project(unit.position),
      heading: Math.PI - ((unit.heading ?? 0) * Math.PI) / 180,
    };
    trips.set(unit.resource_id, {
      id: unit.resource_id,
      incident: unit.incident_id ?? '',
      decision: unit.decision_id ?? '',
      from: project(unit.station),
      to: unit.destination ? project(unit.destination) : point,
      start: snapshot.updated_at,
      mock: true,
      point,
      track,
      progress: unit.progress,
      source: 'Simulation',
      duration: unit.eta_s,
      distance: unit.remaining_m,
      traffic: unit.traffic ?? [],
      whole: unit.duration_s ?? null,
      others: (unit.alternatives ?? []).map((way) => ({ points: way.route.map(project), traffic: way.traffic, seconds: way.duration_s })),
      reason: unit.phase,
    });
  }
  return trips;
}

export function useJourneys(
  snapshot: OpsSnapshot,
  enabled: boolean,
  connected: boolean,
) {
  const execution = snapshot.state?.execution;
  const authoritative = execution?.enabled;
  const samples = useMemo(
    () => (authoritative && enabled ? executionJourneys(execution) : null),
    [execution, enabled, authoritative],
  );
  const key = JSON.stringify(
    enabled && !authoritative ? assignments(snapshot) : [],
  );
  const [data, setData] = useState<{ key: string; items: Route[] } | null>(
    null,
  );
  const [retry, refresh] = useState(0);
  const [preview, setPreview] = useState({
    key: '',
    unit: '',
    value: 0,
    playing: false,
  });
  if (data && data.key !== key) setData(null);
  if (preview.key && preview.key !== key)
    setPreview({ key: '', unit: '', value: 0, playing: false });
  const running = connected && !!snapshot.state?.running;
  const routes = data?.key === key ? data.items : null;
  const active = preview.key === key && !!routes;
  const playing = active && preview.playing;
  useEffect(() => {
    const list = JSON.parse(key) as Assignment[];
    if (!list.length) return;
    const controller = new AbortController();
    let stale = false;
    const timer = setTimeout(() => controller.abort(), 10000);
    void Promise.all(
      list.map(async (a) => {
        try {
          const r = await api.getIncidentRoute(
            a.incident,
            a.id,
            controller.signal,
          );
          return prepare(
            a,
            r.resource_id === a.id && r.incident_id === a.incident
              ? r
              : undefined,
          );
        } catch {
          return prepare(a);
        }
      }),
    )
      .then((items) => {
        if (!stale) setData({ key, items });
      })
      .finally(() => clearTimeout(timer));
    return () => {
      stale = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [key, retry]);
  // Explicit operator preview, independent of authoritative time. Never write it back.
  useEffect(() => {
    if (!playing || !running) return;
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now(),
        delta = Math.min(now - last, 150) / 12000;
      last = now;
      if (document.hidden) return;
      setPreview((p) => {
        const value = Math.min(1, p.value + delta);
        return { ...p, value, playing: value < 1 };
      });
    }, 80);
    return () => clearInterval(timer);
  }, [playing, running]);
  const clock = snapshot.state?.simulated_time ?? '';
  const journeys = useMemo(
    () =>
      new Map(
        (routes ?? []).map((r) => {
          const progress =
            active && (!preview.unit || preview.unit === r.id)
              ? preview.value
              : (routeProgress(r.start, clock, r.duration) ??
                (r.track ? 0 : null));
          return [
            r.id,
            {
              ...r,
              progress,
              point:
                r.track && progress != null
                  ? pointAlong(r.track, r.track.total * progress)
                  : null,
            },
          ];
        }),
      ),
    [routes, active, clock, preview.unit, preview.value],
  );
  return {
    execution,
    journeys: samples ?? journeys,
    running,
    loading: key !== '[]' && !routes,
    playing,
    active,
    refresh: () => {
      setData(null);
      refresh((n) => n + 1);
    },
    unit: preview.unit,
    play: (unit = '') =>
      setPreview({
        key,
        unit,
        value:
          active && unit === preview.unit && preview.value < 1
            ? preview.value
            : 0,
        playing: unit !== preview.unit || !playing,
      }),
    stop: () => setPreview({ key: '', unit: '', value: 0, playing: false }),
  };
}
export const JourneyContext = createContext<ReturnType<
  typeof useJourneys
> | null>(null);
export function useTravel() {
  return useContext(JourneyContext);
}
