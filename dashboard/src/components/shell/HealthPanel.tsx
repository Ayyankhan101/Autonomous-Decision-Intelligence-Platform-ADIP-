import { CircleCheck, CircleX, RefreshCw, TriangleAlert } from 'lucide-react';
import { useLoad } from '../../hooks/useLoad';
import { clockTime, duration } from '../../lib/time';
import { historyApi } from '../../services/history';
import { Badge, LoadProblem, Panel } from '../parts';
import { useVisibleTick } from './useVisibleTick';
import './shell.css';

const label = (name: string) => {
  const text = name.replaceAll('_', ' ');
  return text[0].toUpperCase() + text.slice(1);
};

/** A process that has run for days is not "1560 min". */
const uptime = (seconds: number) => {
  if (seconds < 3600) return duration(seconds);
  const hours = Math.floor(seconds / 3600);
  return hours < 48 ? `${hours} h ${Math.floor((seconds % 3600) / 60)} min` : `${Math.floor(hours / 24)} d ${hours % 24} h`;
};

/** The checks that the backend runs on itself. They are asked again every 30 seconds while the tab is visible. */
export function HealthPanel() {
  const tick = useVisibleTick(30_000);
  const { data, error, retry } = useLoad('health', (signal) => historyApi.health(signal), tick);

  return (
    <Panel
      title="System health"
      note="The checks that the backend runs on itself. They are asked again every 30 seconds while this page is open."
      actions={
        <button type="button" className="btn" onClick={retry}>
          <RefreshCw size={14} aria-hidden /> Check now
        </button>
      }
    >
      {error && !data && <LoadProblem error={`The health checks could not be loaded. ${error}`} retry={retry} />}
      {error && data && (
        <p className="load-problem" role="alert">
          The last refresh failed. {error} The results below are from {clockTime(data.checked_at)}.
        </p>
      )}
      {!data && !error && (
        <p className="soft" role="status">
          Checking…
        </p>
      )}
      {data && (
        <>
          <p>
            {data.status === 'ok' ? (
              <Badge tone="green" icon={<CircleCheck size={13} aria-hidden />}>
                Status: OK
              </Badge>
            ) : (
              <Badge tone="amber" icon={<TriangleAlert size={13} aria-hidden />}>
                Status: degraded
              </Badge>
            )}
          </p>
          <ul className="check-list">
            {data.checks.map((check) => (
              <li key={check.name}>
                <div>
                  <b>{label(check.name)}</b>
                  <p>{check.detail}</p>
                </div>
                {check.ok ? (
                  <Badge tone="green" icon={<CircleCheck size={13} aria-hidden />}>
                    Passed
                  </Badge>
                ) : (
                  <Badge tone="red" icon={<CircleX size={13} aria-hidden />}>
                    Failed
                  </Badge>
                )}
              </li>
            ))}
          </ul>
          <p className="sh-meta">
            Checked at {clockTime(data.checked_at)}. Backend uptime: {uptime(data.uptime_s)}.
          </p>
        </>
      )}
    </Panel>
  );
}
