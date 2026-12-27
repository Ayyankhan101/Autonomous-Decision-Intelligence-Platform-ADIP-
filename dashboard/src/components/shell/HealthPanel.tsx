import { CircleAlert, CircleCheck, CircleHelp, CircleX, RefreshCw, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useCan } from '../../hooks/useAccess';
import { useLoad } from '../../hooks/useLoad';
import { adviserLine, capability, type Level as Known } from '../../lib/engine';
import { denyReason } from '../../lib/roles';
import { clockTime, duration } from '../../lib/time';
import { api } from '../../services/api';
import { historyApi } from '../../services/history';
import type { AuditVerifyResponse, StatePayload } from '../../types/api';
import { Badge, LoadProblem, Panel } from '../parts';
import { useVisibleTick } from './useVisibleTick';
import './shell.css';

const label = (name: string) => {
  const text = name.replaceAll('_', ' ');
  return text[0].toUpperCase() + text.slice(1);
};

const count = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? '' : 's'}`;

/** A process that has run for days is not "1560 min". */
const uptime = (seconds: number) => {
  if (seconds < 3600) return duration(seconds);
  const hours = Math.floor(seconds / 3600);
  return hours < 48 ? `${hours} h ${Math.floor((seconds % 3600) / 60)} min` : `${Math.floor(hours / 24)} d ${hours % 24} h`;
};

type Level = Known | 'bad';
const LEVEL = {
  ok: { tone: 'green', Icon: CircleCheck },
  warn: { tone: 'amber', Icon: CircleAlert },
  bad: { tone: 'red', Icon: CircleX },
  off: { tone: 'grey', Icon: CircleHelp },
} as const;

interface HealthPanelProps {
  state: StatePayload | null;
  visionStatus: string | null;
  isConnected: boolean;
  /** Why the last request to the backend failed. */
  lastError?: string | null;
}

/** The parts that the app depends on. A part that is not confirmed is grey, never green. */
function Services({ state, visionStatus, isConnected, lastError }: HealthPanelProps) {
  const mayVerify = useCan('verify');
  const [check, setCheck] = useState<(AuditVerifyResponse & { at: string }) | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const verify = async () => {
    setChecking(true);
    setError('');
    try {
      const result = await api.auditVerify();
      setCheck({ ...result, at: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) });
    } catch (failure) {
      setCheck(null);
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setChecking(false);
    }
  };

  let audit: [Level, string, string] = ['off', 'Not checked', 'Not checked since this page opened.'];
  if (state?.audit_write_failed) audit = ['bad', 'Write failed', 'A record could not be written, so the log may be incomplete. Check the disk permissions and the audit path.'];
  else if (error) audit = ['warn', 'Check did not run', `The check did not run. ${error}`];
  else if (check)
    audit = check.ok
      ? [isConnected ? 'ok' : 'off', isConnected ? 'Intact' : 'Not confirmed, backend offline', `Checked at ${check.at} on this computer: ${count(check.entry_count, 'record')}, and the chain was intact.`]
      : ['bad', 'Broken', `Checked at ${check.at} on this computer: the chain is broken at record ${check.broken_at ?? 'unknown'}.`];

  const model = (engine: 'laya' | 'vision', mode: string | undefined, status: string | null | undefined): [Level, string, string] => {
    if (!mode) return ['off', 'No data yet', 'The backend has not named a mode.'];
    const { level, text } = capability(engine, mode, status, isConnected);
    return [level, text, `${adviserLine(mode, status).text}${isConnected ? '' : ' That was before the connection was lost.'}`];
  };
  const rows: [string, Level, string, string][] = [
    !isConnected
      ? ['Decision backend', 'bad', 'Offline', `Not reachable. Check that the JevCity backend is running.${lastError ? ` (${lastError})` : ''}`]
      : state
        ? ['Decision backend', 'ok', 'Connected', `Kept in memory until it restarts or is reset: ${count(state.incident_count, 'incident')} and ${count(state.decision_count, 'decision')}.`]
        : ['Decision backend', 'off', 'No data yet', 'It has not answered since this page opened.'],
    ['AI recommendations (Laya)', ...model('laya', state?.laya_mode, state?.last_laya_status)],
    ['Image analysis', ...model('vision', state?.vision_mode, visionStatus)],
    ['Audit log', ...audit],
  ];

  return (
    <>
      <ul className="check-list">
        {rows.map(([name, level, word, text]) => {
          const { tone, Icon } = LEVEL[level];
          return (
            <li key={name}>
              <div>
                <b>{name}</b>
                <p role={name === 'Audit log' ? 'status' : undefined}>{text}</p>
              </div>
              <Badge tone={tone} icon={<Icon size={13} aria-hidden />}>
                {word}
              </Badge>
            </li>
          );
        })}
      </ul>
      <p>
        <button type="button" className="btn" disabled={checking || !isConnected || !mayVerify} aria-describedby={mayVerify ? undefined : 'verify-why'} onClick={() => void verify()}>
          {checking ? 'Checking…' : 'Check the audit log'}
        </button>
      </p>
      {!mayVerify && (
        <p id="verify-why" className="soft">
          {denyReason([], 'verify')}
        </p>
      )}
    </>
  );
}

/**
 * System Diagnostics: how the parts behind the app are doing. The backend also runs checks on itself. They are asked
 * again every 30 seconds while the tab is visible.
 */
export function HealthPanel(props: HealthPanelProps) {
  const { state, isConnected } = props;
  const tick = useVisibleTick(30_000);
  const { data, error, retry } = useLoad('health', (signal) => historyApi.health(signal), tick);
  // Old results stay readable, but green is only for what is true now.
  const stale = !!error || !isConnected;
  const passed = stale ? 'grey' : 'green';

  return (
    <Panel
      title="System Diagnostics"
      note="For administrators and developers. The backend checks run again every 30 seconds while this page is open."
      actions={
        <button type="button" className="btn" onClick={retry}>
          <RefreshCw size={14} aria-hidden /> Check now
        </button>
      }
    >
      <h3>Services</h3>
      <Services {...props} />
      <h3>Backend checks</h3>
      {error && !data && <LoadProblem error={`The health checks could not be loaded. ${error}`} retry={retry} />}
      {stale && data && (
        <p className="load-problem" role="alert">
          {error ? `The last refresh failed. ${error}` : 'The backend does not answer now.'} The results below are from {clockTime(data.checked_at)}.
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
              <Badge tone={passed} icon={<CircleCheck size={13} aria-hidden />}>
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
                  <Badge tone={passed} icon={<CircleCheck size={13} aria-hidden />}>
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
      <p className="sh-meta">
        ADIP v0.1.0{globalThis.location && ` on ${globalThis.location.host}`}
        {state && `. Seeds: session ${state.session_seed}, scenario ${state.scenario_seed}`}.
      </p>
    </Panel>
  );
}
