import { describeUnit } from './ops/executionText';
import { useTravel } from './ops/journeys';
export function RouteControls() {
  const travel = useTravel();
  if (!travel) return null;
  if (travel.execution?.enabled) {
    const active = travel.execution.units.filter(
      (u) => u.incident_id && u.phase !== 'released',
    );
    if (!active.length) return null;
    return (
      <details className="route-note">
        <summary>Simulated fleet · {active.length} {active.length === 1 ? 'unit' : 'units'}</summary>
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
