import { useState } from 'react';
import {
  ArrowRight,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  FileText,
  Image,
  LockKeyhole,
  Settings2,
  Truck,
  UserCheck,
} from 'lucide-react';
import { useCan } from '../hooks/useAccess';
import { api } from '../services/api';
import {
  NO_FILTERS,
  averageTravel,
  compareCases,
  isOpenCase,
  isTopPriority,
  type Case,
  type CaseFilters,
} from '../lib/cases';
import { adviserLine } from '../lib/engine';
import { ofThisRun } from '../lib/notifications';
import { whatNow } from '../lib/now';
import { outcome } from '../lib/story';
import { reportedAt } from '../lib/reports';
import { denyReason } from '../lib/roles';
import { clockTime, duration } from '../lib/time';
import type { DashboardTab } from '../lib/views';
import type { AuditEntry, AuditVerifyResponse, DecisionState, FeedsResponse, StatePayload } from '../types/api';
import type { OpsSnapshot } from './ops/opsData';
import { CaseName, Empty, Panel, PriorityBadge, TypeIcon } from './parts';

interface CityDashboardProps {
  cases: Case[];
  snapshot: OpsSnapshot;
  feeds: FeedsResponse | null;
  isConnected: boolean;
  /** Opens City Operations with the list already filtered. */
  onShow: (filters: CaseFilters, view?: 'incidents' | 'fleet') => void;
  onOpenCase: (incidentId: string) => void;
  onGo: (tab: DashboardTab) => void;
}

const ACTIVITY: Record<string, { icon: typeof FileText; text: (entry: AuditEntry) => string }> = {
  DECISION_EMITTED: { icon: FileText, text: (e) => outcome[e.after_state as DecisionState] ?? 'Decision recorded' },
  OVERRIDE_APPLIED: { icon: UserCheck, text: (e) => `${e.actor} changed the decision` },
  INCIDENT_RESOLVED: {
    icon: LockKeyhole,
    text: (e) => (e.actor === 'system' ? 'Closed when the simulated response ended' : `Closed by ${e.actor}`),
  },
  POLICY_POSITION_SWITCHED: { icon: Settings2, text: () => 'Policy position changed' },
  VISION_ATTACHED: { icon: Image, text: () => 'Image evidence added' },
  REPORT_REJECTED: { icon: FileText, text: () => 'A new report could not be read' },
  RECORDS_LOST: { icon: FileText, text: () => 'Audit records could not be written' },
  LAYA_MODE_SWITCHED: { icon: Settings2, text: () => 'Source of the AI advice changed' },
  VISION_MODE_SWITCHED: { icon: Settings2, text: () => 'Source of the image reading changed' },
};

const count = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? '' : 's'}`;

/** The steps of a simulated trip leave no audit record, so they are added here. The close at its end does leave one. */
const MOVES: Partial<Record<string, string>> = {
  dispatched: 'left the station',
  arrived: 'arrived',
  route_unavailable: 'has no road route',
};

function recentActivity({ auditEntries, state }: OpsSnapshot, cases: Case[]) {
  return [
    ...ofThisRun(auditEntries, cases).map((entry) => {
      const kind = ACTIVITY[entry.action];
      const text = kind?.text(entry) ?? entry.action.replaceAll('_', ' ').toLowerCase();
      return {
        key: entry.entry_id,
        icon: kind?.icon ?? FileText,
        text: text + (entry.incident_id ? ` · ${entry.incident_id}` : ''),
        incidentId: entry.incident_id,
        time: entry.timestamp,
      };
    }),
    ...(state?.execution?.events ?? [])
      .filter((event) => MOVES[event.phase])
      .map((event) => ({
        key: `move-${event.sequence}`,
        icon: Truck,
        text: `Simulated: ${event.resource_id.toUpperCase()} ${MOVES[event.phase]} · ${event.incident_id}`,
        incidentId: event.incident_id,
        time: event.time,
      })),
  ]
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))
    .slice(0, 30);
}

/** The page is the only thing that scrolls, so long lists start short. Cases that wait for a person are never shortened. */
const SHORT_CASES = 5;
const SHORT_ACTIVITY = 8;

function ShowAll({ open, total, onToggle }: { open: boolean; total: number; onToggle: () => void }) {
  return (
    <button type="button" className="link" aria-expanded={open} onClick={onToggle}>
      {open ? 'Show fewer' : `Show all ${total}`}
    </button>
  );
}

export function CityDashboard({ cases, snapshot, feeds, isConnected, onShow, onOpenCase, onGo }: CityDashboardProps) {
  const { state, resources } = snapshot;
  const open = cases.filter(isOpenCase).sort(compareCases);
  const waiting = open.filter((item) => item.needsPerson);
  const underWay = open.filter((item) => !item.needsPerson);
  const ready = resources.filter((unit) => unit.status === 'available').length;
  const travel = averageTravel(state?.execution);
  const loaded = state !== null;
  const live = state?.feed_mode === 'live';
  const value = (number: number) => (loaded ? number : '–');

  const [allCases, setAllCases] = useState(false);
  const [allActivity, setAllActivity] = useState(false);
  const known = new Set(cases.map((item) => item.incident.incident_id));
  const activity = recentActivity(snapshot, cases);

  const facts = [
    { label: 'Active incidents', value: value(open.length), note: 'Reported and not closed', go: () => onShow(NO_FILTERS) },
    {
      label: 'High or critical',
      value: value(open.filter(isTopPriority).length),
      note: 'Active, top two priorities',
      go: () => onShow({ ...NO_FILTERS, priority: 'top' }),
    },
    {
      label: 'Waiting for a person',
      value: value(waiting.length),
      note: 'On hold, short or stuck',
      go: () => onShow({ ...NO_FILTERS, show: 'person' }),
    },
    {
      label: 'Units ready',
      value: value(ready),
      unit: loaded ? `of ${resources.length}` : '',
      note: 'Simulated availability',
      go: () => onShow(NO_FILTERS, 'fleet'),
    },
    {
      label: 'Average travel time',
      value: travel ? duration(travel.seconds) : live ? 'Not available' : 'No data yet',
      note: travel
        ? `Start of trip to arrival, ${travel.journeys} simulated ${travel.journeys === 1 ? 'trip' : 'trips'}`
        : live
          ? 'No vehicle tracking is connected'
          : 'No simulated trip has finished',
      go: () => onGo('history'),
    },
  ];

  const row = (item: Case) => {
    const { incident } = item;
    const now = whatNow(item, state);
    return (
      <li key={incident.incident_id}>
        <TypeIcon incident={incident} priority={item.priority} />
        <div>
          <b>
            <CaseName incident={incident} />
          </b>
          <p>{now.title}</p>
          <small>
            {incident.incident_id} · {reportedAt(incident, state?.simulated_time)}
          </small>
        </div>
        <PriorityBadge priority={item.priority} />
        <button
          type="button"
          className={'btn' + (item.needsPerson ? ' primary' : '')}
          aria-label={`${item.needsPerson ? 'Review' : 'Open'} ${incident.incident_id}`}
          onClick={() => onOpenCase(incident.incident_id)}
        >
          {item.needsPerson ? 'Review' : 'Open'}
        </button>
      </li>
    );
  };

  return (
    <div className="px dash">
      <section className="facts" aria-label="City status">
        {facts.map((fact) => (
          <button type="button" key={fact.label} onClick={fact.go}>
            <span>{fact.label}</span>
            <strong className={fact.value === 'No data yet' || fact.value === 'Not available' ? 'none' : undefined}>
              {fact.value} {fact.unit && <small>{fact.unit}</small>}
            </strong>
            <small>{fact.note}</small>
          </button>
        ))}
      </section>

      <Panel
        className="attention"
        title="Needs attention"
        note="Cases that wait for a person come first."
        actions={
          <button type="button" className="link" onClick={() => onShow(NO_FILTERS)}>
            All incidents <ArrowRight size={14} aria-hidden />
          </button>
        }
      >
        {!loaded ? (
          <Empty title="Waiting for the backend">Incidents appear here when the first snapshot arrives.</Empty>
        ) : open.length === 0 ? (
          <Empty title="Nothing needs attention">There are no open incidents. A quiet city is a normal state.</Empty>
        ) : (
          <>
            {waiting.length > 0 ? <ul>{waiting.map(row)}</ul> : <p className="soft">Nobody needs to decide anything right now.</p>}
            {underWay.length > 0 && (
              <>
                <h3>No action needed</h3>
                <ul>{(allCases ? underWay : underWay.slice(0, SHORT_CASES)).map(row)}</ul>
                {underWay.length > SHORT_CASES && <ShowAll open={allCases} total={underWay.length} onToggle={() => setAllCases(!allCases)} />}
              </>
            )}
          </>
        )}
      </Panel>

      <Panel
        className="activity"
        title="Recent activity"
        note="What was recorded for the current incidents, newest first"
        actions={
          <button type="button" className="link" onClick={() => onGo('audit')}>
            Audit log <ArrowRight size={14} aria-hidden />
          </button>
        }
      >
        {activity.length === 0 && <p className="soft">No activity for the current incidents yet. Older records are in the audit log.</p>}
        <ol>
          {(allActivity ? activity : activity.slice(0, SHORT_ACTIVITY)).map(({ key, icon: Icon, text, incidentId, time }) => (
            <li key={key}>
              <Icon size={15} aria-hidden />
              {incidentId && known.has(incidentId) ? (
                <button type="button" onClick={() => onOpenCase(incidentId)}>
                  {text}
                </button>
              ) : (
                <span>{text}</span>
              )}
              <time dateTime={time}>{clockTime(time)}</time>
            </li>
          ))}
        </ol>
        {activity.length > SHORT_ACTIVITY && <ShowAll open={allActivity} total={activity.length} onToggle={() => setAllActivity(!allActivity)} />}
      </Panel>

      <SystemHealth state={state} feeds={feeds} isConnected={isConnected} />
    </div>
  );
}

type Level = 'ok' | 'warn' | 'bad' | 'off';
const LEVEL = { ok: CircleCheck, warn: CircleAlert, bad: CircleAlert, off: CircleHelp };

function SystemHealth({ state, feeds, isConnected }: { state: StatePayload | null; feeds: FeedsResponse | null; isConnected: boolean }) {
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

  const adviser = state ? adviserLine(state.laya_mode, state.last_laya_status) : null;
  const workingFeeds = feeds?.feeds.filter((feed) => feed.ok).length ?? 0;
  let audit: [Level, string] = ['off', 'Not checked since this page opened.'];
  if (state?.audit_write_failed) audit = ['bad', 'A record could not be written. The log may be incomplete.'];
  else if (error) audit = ['warn', `The check did not run. ${error}`];
  else if (check)
    audit = check.ok
      ? ['ok', `Checked at ${check.at} on this computer: ${count(check.entry_count, 'record')}, and the chain was intact.`]
      : ['bad', `Checked at ${check.at} on this computer: the chain is broken at record ${check.broken_at ?? 'unknown'}.`];

  const rows: [string, Level, string][] = [
    [
      'Decision backend',
      isConnected ? 'ok' : 'bad',
      isConnected
        ? `Connected. Kept in memory until it restarts or is reset: ${count(state?.incident_count ?? 0, 'incident')} and ${count(state?.decision_count ?? 0, 'decision')}.`
        : 'Not reachable. The figures on this page may be out of date.',
    ],
    [
      'Laya adviser',
      adviser?.level ?? 'off',
      adviser?.text ?? 'No data yet.',
    ],
    [
      'Image analysis',
      state?.vision_mode === 'live' ? 'ok' : 'off',
      !state?.vision_mode ? 'No data yet.' : state.vision_mode === 'live' ? 'Live model.' : state.vision_mode === 'cache' ? 'Stored answers.' : 'Mock answers, not a live model.',
    ],
    ['Audit log', ...audit],
    [
      'Outside feeds',
      !feeds || feeds.mode === 'mock' ? 'off' : workingFeeds === feeds.feeds.length ? 'ok' : 'warn',
      !feeds ? 'No data yet.' : feeds.mode === 'mock' ? 'Off in mock mode. Feeds only add context.' : `${workingFeeds} of ${feeds.feeds.length} answered last time. Feeds only add context.`,
    ],
    [
      'Simulated travel',
      state?.execution?.enabled ? 'ok' : 'off',
      state?.execution?.enabled ? `On, at ${state.execution.speed}× speed. Not GPS.` : 'Off. Units are assigned, but movement is not shown.',
    ],
  ];

  return (
    <Panel className="health" title="System health" note="What this page is running on">
      <ul>
        {rows.map(([name, level, text]) => {
          const Icon = LEVEL[level];
          return (
            <li key={name} className={'h-' + level}>
              <Icon size={16} aria-hidden />
              <div>
                <b>{name}</b>
                <span role={name === 'Audit log' ? 'status' : undefined}>{text}</span>
              </div>
            </li>
          );
        })}
      </ul>
      <button type="button" className="btn" disabled={checking || !isConnected || !mayVerify} aria-describedby={mayVerify ? undefined : 'verify-why'} onClick={() => void verify()}>
        {checking ? 'Checking…' : 'Check the audit log'}
      </button>
      {!mayVerify && <p id="verify-why" className="soft">{denyReason([], 'verify')}</p>}
    </Panel>
  );
}
