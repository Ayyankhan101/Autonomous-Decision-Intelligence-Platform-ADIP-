import { describeUnit } from './ops/executionText';
import { outcome } from '../lib/story';
import { useTravel } from './ops/journeys';
import type { OpsSnapshot } from './ops/opsData';
export function RouteControls() {
  const travel = useTravel();
  if (!travel) return null;
  if (travel.execution?.enabled) {
    const active = travel.execution.units.filter(
      (u) => u.incident_id && u.phase !== 'released',
    );
    return (
      <details className="route-note">
        <summary>Simulated fleet · {active.length} records</summary>
        <div>
          {active.map((unit) => (
            <p key={unit.resource_id}>
              {describeUnit(unit)}{' '}
              {unit.eta_s != null && 'ETA ' + unit.eta_s + ' simulated seconds'}
            </p>
          ))}
          <p>
            Offline road exercises · no GPS. Units become available on return.
          </p>
        </div>
      </details>
    );
  }
  if (travel.loading)
    return <span role="status">Loading assigned routes…</span>;
  const routes = [...travel.journeys.values()];
  if (!routes.length) return null;
  const canPlay = routes.some((r) => r.track);
  return (
    <div className="twin-inline">
      {canPlay && (
        <button disabled={!travel.running} onClick={() => travel.play()}>
          {travel.playing ? 'Pause preview' : 'Play route preview'}
        </button>
      )}
      {travel.active && <button onClick={travel.stop}>Exit preview</button>}
      <details className="route-note">
        <summary>
          {travel.active
            ? '12s visual replay'
            : canPlay
              ? 'Route illustrations'
              : 'No connected route'}{' '}
          · {routes.length} · simulated fleet
        </summary>
        <div>
          {routes.map((r) => (
            <p key={r.id}>
              {r.id} → {r.incident} · {r.reason}{' '}
              {r.track && (
                <>
                  {' '}
                  {r.source === 'OSRM'
                    ? 'OSRM'
                    : 'Illustrative major streets, snapped endpoints'}{' '}
                  {r.progress != null && Math.round(r.progress * 100) + '%'}{' '}
                  {r.distance != null && Math.round(r.distance) + ' m'}{' '}
                  {r.duration != null &&
                    Math.round(r.duration) + ' s estimated'}
                </>
              )}
            </p>
          ))}
          <p>
            Preview only. The endpoint does not confirm arrival. Simulation time
            advances with events.
          </p>
          <button onClick={travel.refresh}>Refresh routes</button>
        </div>
      </details>
    </div>
  );
}

export function EventRail({
  snapshot,
  selected,
  onSelect,
}: {
  snapshot: OpsSnapshot;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const execution = snapshot.state?.execution;
  const events = [
    ...snapshot.incidents.map((i) => ({
      time: i.first_seen_simulated,
      id: i.incident_id,
      title: i.incident_type.replaceAll('_', ' ') + ' reported',
      detail: i.zone,
    })),
    ...snapshot.decisions
      .filter((d) => !d.dry_run)
      .map((d) => ({
        time: d.decision_time_simulated,
        id: d.incident_id,
        title: (d.override ? 'Override · ' : '') + outcome[d.state],
        detail: [d.decision_id, ...d.assigned_resource_ids].join(' · '),
      })),
    ...(execution?.events ?? []).map((e) => ({
      time: e.time,
      id: e.incident_id,
      title: 'Simulation · ' + e.phase.replaceAll('_', ' '),
      detail: e.resource_id + ' · ' + e.decision_id,
    })),
    ...snapshot.incidents
      .filter(
        (i) =>
          i.lifecycle === 'resolved' &&
          !execution?.events.some(
            (e) => e.incident_id === i.incident_id && e.phase === 'resolved',
          ),
      )
      .map((i) => ({
        time: i.latest_simulated,
        id: i.incident_id,
        title: 'Resolved',
        detail: 'Last recorded update',
      })),
  ].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  return (
    <details className="event-rail">
      <summary>
        Simulation timeline · {events.length} records{' '}
        <span>
          {snapshot.state?.simulated_time?.slice(11, 19)} ·{' '}
          {snapshot.state
            ? snapshot.state.running
              ? 'Running'
              : 'Paused'
            : 'Waiting'}
        </span>
      </summary>
      <div className="event-track">
        {!events.length && 'No incident or decision records in this session.'}
        {events.map((e, n) => (
          <button
            key={n}
            aria-pressed={selected === e.id}
            onClick={() => {
              onSelect(e.id);
            }}
          >
            <time title={e.time}>
              {e.time.slice(11, 19)} · {e.id}
            </time>
            <strong>{e.title}</strong>
            <small>{e.detail}</small>
          </button>
        ))}
      </div>
    </details>
  );
}
