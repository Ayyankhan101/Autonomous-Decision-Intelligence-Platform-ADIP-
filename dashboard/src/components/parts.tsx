import type { ReactNode } from 'react';
import {
  Car,
  ChevronRight,
  CircleAlert,
  CircleDashed,
  CircleDot,
  CircleMinus,
  CirclePause,
  FileWarning,
  Flame,
  TrafficCone,
  Waves,
} from 'lucide-react';
import { CASE_STATUS_LABEL, type CaseStatus } from '../lib/cases';
import { isUnreadable } from '../lib/reports';
import type { IncidentRecord, IncidentType, Priority } from '../types/api';
import { INCIDENT_TYPE_LABEL } from './ops/opsData';

/** Shared building blocks for the product pages. Every colour comes with a word or an icon. */
export type Tone = 'red' | 'amber' | 'green' | 'blue' | 'grey';

export const Badge = ({ tone, icon, children }: { tone: Tone; icon?: ReactNode; children: ReactNode }) => (
  <span className={'badge t-' + tone}>
    {icon}
    {children}
  </span>
);

const PRIORITY: Record<Priority, { label: string; tone: Tone; bars: number }> = {
  LOW: { label: 'Low', tone: 'blue', bars: 1 },
  MEDIUM: { label: 'Medium', tone: 'amber', bars: 2 },
  HIGH: { label: 'High', tone: 'amber', bars: 3 },
  CRITICAL: { label: 'Critical', tone: 'red', bars: 4 },
};
export function PriorityBadge({ priority }: { priority: Priority | null }) {
  if (!priority) return <Badge tone="grey">Priority not set</Badge>;
  const { label, tone, bars } = PRIORITY[priority];
  return (
    <Badge
      tone={tone}
      icon={
        <i className={'bars b' + bars} aria-hidden>
          <b />
          <b />
          <b />
          <b />
        </i>
      }
    >
      {label}
      <span className="sr"> priority</span>
    </Badge>
  );
}

const STATUS: Record<CaseStatus, [Tone, typeof CircleDot]> = {
  assessing: ['blue', CircleDashed],
  held: ['amber', CirclePause],
  shortage: ['red', CircleAlert],
  rejected: ['amber', CircleAlert],
  no_unit: ['amber', CircleAlert],
  no_dispatch: ['grey', CircleMinus],
  stuck: ['amber', CircleAlert],
  assigned: ['blue', CircleDot],
  travelling: ['blue', CircleDot],
  on_scene: ['blue', CircleDot],
  closed: ['grey', CircleMinus],
};
export function StatusBadge({ status }: { status: CaseStatus }) {
  const [tone, Icon] = STATUS[status];
  return (
    <Badge tone={tone} icon={<Icon size={13} aria-hidden />}>
      {CASE_STATUS_LABEL[status]}
    </Badge>
  );
}

const TYPE_ICON: Record<IncidentType, typeof Car> = {
  accident: Car,
  fire: Flame,
  flood: Waves,
  traffic_spike: TrafficCone,
};
export function TypeIcon({ incident, priority }: { incident: IncidentRecord; priority: Priority | null }) {
  const Icon = isUnreadable(incident) ? FileWarning : TYPE_ICON[incident.incident_type];
  return (
    <span className={'type-ic p-' + (priority ?? 'NONE')}>
      <Icon size={18} aria-hidden />
    </span>
  );
}

/** The type and zone of a case, or neither when its report could not be read. */
export const CaseName = ({ incident }: { incident: IncidentRecord }) =>
  isUnreadable(incident) ? (
    <>Unreadable report</>
  ) : (
    <>
      {INCIDENT_TYPE_LABEL[incident.incident_type]}, <span className="zone">{incident.zone}</span>
    </>
  );

export const Panel = ({
  title,
  note,
  actions,
  children,
  className = '',
}: {
  title: string;
  note?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) => (
  <section className={'panel ' + className}>
    <header className="panel-h">
      <div>
        <h2>{title}</h2>
        {note && <p>{note}</p>}
      </div>
      {actions}
    </header>
    <div className="panel-b">{children}</div>
  </section>
);

export const Empty = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="empty">
    <strong>{title}</strong>
    <p>{children}</p>
  </div>
);

export const More = ({ title, open = false, children }: { title: string; open?: boolean; children: ReactNode }) => (
  <details className="more" open={open}>
    <summary>
      <ChevronRight size={15} aria-hidden /> {title}
    </summary>
    <div>{children}</div>
  </details>
);

/** The sections of a page. The address holds the open one, so a link and the Back button work. */
export function Tabs<T extends string>({ label, items, value, onChange }: { label: string; items: [T, string][]; value: T; onChange: (value: T) => void }) {
  return (
    <nav className="tabs" aria-label={label}>
      {items.map(([id, name]) => (
        <button key={id} type="button" aria-current={id === value ? 'page' : undefined} onClick={() => onChange(id)}>
          {name}
        </button>
      ))}
    </nav>
  );
}

/** A request that failed: what happened, and one way to try again. */
export const LoadProblem = ({ error, retry }: { error: string; retry: () => void }) => (
  <div className="load-problem" role="alert">
    <p>{error}</p>
    <button type="button" className="btn" onClick={retry}>
      Try again
    </button>
  </div>
);
