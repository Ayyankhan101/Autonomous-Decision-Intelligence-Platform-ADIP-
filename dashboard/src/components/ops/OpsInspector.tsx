import {useTravel} from './journeys'
/**
 * Floating entity inspector (D.7): header (icon, id, zone), chips
 * (lifecycle / priority / decision-state / validation), confidence progress
 * bar, zebra KV rows. Actions: override shield (guardrail-hold decisions
 * only), focus crosshair, focus-zone, open-in-Command, close. Selected
 * entity vanished between polls ⇒ inspector unmounts (never stale ghost data).
 */
import { AlertOctagon, Crosshair, ExternalLink, ShieldAlert, Truck, X } from 'lucide-react';
import type { IncidentRecord, Resource } from '../../types/api';
import type { OpsSnapshot } from './opsData';
import {
  decisionStateMeta,
  entityPos,
  INCIDENT_TYPE_LABEL,
  LIFECYCLE_STAGES,
  lifecycleIndex,
  PRIORITY_META,
  RESOURCE_STATUS_META,
  RESOURCE_TYPE_LABEL,
} from './opsData';
import { useCan } from '../../hooks/useAccess';
import { latestDecisionByIncident } from '../../lib/decisions';
import { canOverrideIncident } from '../../lib/resolveIncident';
import { useOpsStore } from './opsStore';
import { Chip, KVRow, OpsCard, ProgressBar } from './opsUi';
import type { Tone } from './opsTheme';
import { primaryReason } from '../../lib/primaryReason';

function fmtClock(iso: string | null | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  return Number.isNaN(t) ? String(iso) : new Date(t).toISOString().slice(11, 19);
}

function Header({
  icon: Icon,
  title,
  zone,
  onClose,
}: {
  icon: typeof Truck;
  title: string;
  zone: string;
  onClose: () => void;
}) {
  return (
    <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-700">
      <span className="flex h-7 w-7 items-center justify-center rounded-md bg-blue-600/10 text-blue-600 dark:bg-cyan-500/15 dark:text-cyan-300">
        <Icon className="h-4 w-4" />
      </span>
      <span className="font-mono text-xs font-bold tracking-wide">{title}</span>
      <Chip tone="neutral" className="ml-1">{zone}</Chip>
      <button
        onClick={onClose}
        data-testid="insp-close"
        className="ml-auto p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
        aria-label="close inspector"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function Actions({
  canOverride,
  onOverride,
  onCrosshair,
  onOpenCommand,
  openLabel,
}: {
  canOverride?: boolean;
  onOverride?: () => void;
  onCrosshair?: () => void;
  onOpenCommand?: () => void;
  openLabel: string;
}) {
  const mayDecide = useCan('decide');
  const btn =
    'flex items-center gap-1 rounded border border-slate-300 px-2 py-1 font-mono text-[10px] uppercase tracking-wide text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800';
  return (
    <div className="flex items-center gap-1.5 px-3 pb-3 pt-2">
      {canOverride && onOverride && (
        <>
          <button
            onClick={onOverride}
            data-testid="insp-override"
            disabled={!mayDecide}
            title={mayDecide ? undefined : 'Your role cannot do this'}
            aria-describedby={mayDecide ? undefined : 'insp-override-why'}
            className={`${btn} border-rose-300 text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-rose-500/50 dark:text-rose-300 dark:hover:bg-rose-500/10`}
          >
            <ShieldAlert className="h-3 w-3" /> Override
          </button>
          {!mayDecide && (
            <span id="insp-override-why" className="sr-only">
              Your role cannot do this
            </span>
          )}
        </>
      )}
      {onCrosshair && (
        <button onClick={onCrosshair} className={btn} data-testid="insp-focus">
          <Crosshair className="h-3 w-3" /> Focus
        </button>
      )}
      {onOpenCommand && (
        <button onClick={onOpenCommand} className={btn} data-testid="insp-open-command">
          <ExternalLink className="h-3 w-3" /> {openLabel}
        </button>
      )}
    </div>
  );
}

function IncidentInspector({
  inc,
  decisions,
  onOpenInCommand,
  onOverride,
}: {
  inc: IncidentRecord;
  decisions: OpsSnapshot['decisions'];
  onOpenInCommand?: (kind: 'incident' | 'resource', id: string) => void;
  onOverride?: () => void;
}) {
  const select = useOpsStore((s) => s.select);
  const focusAt = useOpsStore((s) => s.focusAt);
  const zoneFocus = useOpsStore((s) => s.zoneFocus);
  const setZoneFocus = useOpsStore((s) => s.setZoneFocus);

  const latest = latestDecisionByIncident(decisions).get(inc.incident_id);
  const stage = lifecycleIndex(inc.lifecycle);
  const { x, z } = entityPos(inc.lat, inc.lon, inc.zone, inc.incident_id); // same placement as the scene
  const overridesAllowed =
    canOverrideIncident(inc) &&
    !!latest &&
    (latest.state === 'HOLD_FOR_HUMAN' || latest.state === 'CONTENTION_ESCALATION');

  return (
    <>
      <Header icon={AlertOctagon} title={inc.incident_id} zone={inc.zone} onClose={() => select(null)} />
      <div className="flex flex-wrap gap-1 px-3 pt-2">
        <Chip tone="info" testid="insp-lifecycle">
          {LIFECYCLE_STAGES[stage].replace(/_/g, ' ')}
        </Chip>
        <Chip tone={(PRIORITY_META[latest?.priority ?? 'MEDIUM'].tone as Tone) ?? 'neutral'} testid="insp-priority">
          {latest?.priority ?? 'NO CALL'}
        </Chip>
        {latest && (
          <Chip
            tone={
              decisionStateMeta(latest.state).level === 'ok'
                ? 'good'
                : decisionStateMeta(latest.state).level === 'warn'
                  ? 'warn'
                  : 'bad'
            }
            testid="insp-state"
          >
            {latest.state.replace(/_/g, ' ')}
          </Chip>
        )}
        {inc.validation_status !== 'valid' && <Chip tone="warn">{inc.validation_status}</Chip>}
      </div>
      {latest?.overall_confidence != null && (
        <div className="px-3 pt-2">
          <div className="mb-1 flex justify-between font-mono text-[9px] uppercase tracking-widest text-slate-500 dark:text-slate-400">
            <span>confidence</span>
            <span data-testid="insp-confidence">{Math.round(latest.overall_confidence * 100)}%</span>
          </div>
          <ProgressBar value={latest.overall_confidence} testid="insp-confidence-bar" />
        </div>
      )}
      <div className="mt-2">
        <KVRow label="type">{INCIDENT_TYPE_LABEL[inc.incident_type]}</KVRow>
        <KVRow label="LAYA proposal">{latest?.laya?.recommended_resource_type?.replaceAll('_',' ')??'Unavailable'}</KVRow>
        <KVRow label="assigned">{inc.assigned_resource_ids.join(', ')||'None recorded'}</KVRow>
        <KVRow label="details">{inc.notes ?? '—'}</KVRow>
        <KVRow label="detected">{fmtClock(inc.first_seen_simulated)}</KVRow>
        <KVRow label="last update">{fmtClock(inc.latest_simulated)}</KVRow>
        <KVRow label="sources">{inc.source_ids.join(', ') || '—'}</KVRow>
        <KVRow label="reports">{String(inc.report_count)}</KVRow>
        <KVRow label="matched">
          {latest?.matched_rules?.join(', ') || '—'}
        </KVRow>
        <KVRow label="reasons">{(latest && primaryReason(latest)) ?? '—'}</KVRow>
        <KVRow label="scene x/z">{`${x.toFixed(1)} / ${z.toFixed(1)}`}</KVRow>
      </div>
      <Actions
        openLabel="Command"
        canOverride={overridesAllowed}
        onOverride={onOverride}
        onCrosshair={() => focusAt(x, z)}
        onOpenCommand={onOpenInCommand ? () => onOpenInCommand('incident', inc.incident_id) : undefined}
      />
      <div className="px-3 pb-2">
        <button
          data-testid="insp-focus-zone"
          onClick={() => setZoneFocus(zoneFocus === inc.zone ? null : inc.zone)}
          className="w-full rounded border border-slate-300 py-1 font-mono text-[10px] uppercase tracking-widest text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          {zoneFocus === inc.zone ? 'clear zone focus' : `focus zone ${inc.zone}`}
        </button>
      </div>
    </>
  );
}

function ResourceInspector({
  res,
  incidents,
  onOpenInCommand,
}: {
  res: Resource;
  incidents: OpsSnapshot['incidents'];
  onOpenInCommand?: (kind: 'incident' | 'resource', id: string) => void;
}) {
  const select = useOpsStore((s) => s.select);
  const focusAt = useOpsStore((s) => s.focusAt);
  const zoneFocus = useOpsStore((s) => s.zoneFocus);
  const setZoneFocus = useOpsStore((s) => s.setZoneFocus);
  const meta = RESOURCE_STATUS_META[res.status];
  const assignedInc = res.assigned_incident_id
    ? incidents.find((i) => i.incident_id === res.assigned_incident_id)
    : null;
  const trip=useTravel()?.journeys.get(res.resource_id)
  const following=useOpsStore(s=>s.following===res.resource_id)
  const {x,z}=trip?.point??entityPos(res.lat,res.lon,res.zone,res.resource_id,.006); // mock units have no lat/lon

  return (
    <>
      <Header icon={Truck} title={`${res.resource_id} · ${RESOURCE_TYPE_LABEL[res.type]}`} zone={res.zone} onClose={() => select(null)} />
      <div className="flex flex-wrap gap-1 px-3 pt-2">
        <Chip tone={res.status === 'offline' ? 'neutral' : res.status === 'busy' ? 'warn' : 'good'} testid="insp-res-status">
          {meta.label}
        </Chip>
        <Chip tone="neutral">eco {res.eco_score ?? '—'}</Chip>
      </div>
      <div className="mt-2">
        <KVRow label="type">{RESOURCE_TYPE_LABEL[res.type]}</KVRow>
        <KVRow label="status">{meta.label}</KVRow>
        {trip?.source==='Simulation'&&<KVRow label="simulation">{trip.reason?.replaceAll('_',' ')} {trip.duration!=null&&('· ETA '+trip.duration+'s')}</KVRow>}
        {trip?.track && <button className="twin-button" aria-pressed={following} onClick={()=>{if(!following)useOpsStore.setState({focusPoint:{x,z},zoom:5200});useOpsStore.setState({following:following?null:res.resource_id})}}>{following?'Stop following':'Follow vehicle'} · {trip.progress==null?'preview only':Math.round(trip.progress*100)+'%'}</button>}
        <KVRow label="assigned">{res.assigned_incident_id ?? '—'}</KVRow>
        <KVRow label="assigned to">
          {assignedInc
            ? `${assignedInc.incident_id} · ${INCIDENT_TYPE_LABEL[assignedInc.incident_type]}`
            : '—'}
        </KVRow>
        <KVRow label="zone">{res.zone}</KVRow>
        <KVRow label="scene x/z">{`${x.toFixed(1)} / ${z.toFixed(1)}`}</KVRow>
      </div>
      <Actions
        openLabel="Command"
        onOpenCommand={onOpenInCommand ? () => onOpenInCommand('resource', res.resource_id) : undefined}
        onCrosshair={() => focusAt(x, z)}
      />
      <div className="px-3 pb-2">
        <button
          data-testid="insp-focus-zone"
          onClick={() => setZoneFocus(zoneFocus === res.zone ? null : res.zone)}
          className="w-full rounded border border-slate-300 py-1 font-mono text-[10px] uppercase tracking-widest text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          {zoneFocus === res.zone ? 'clear zone focus' : `focus zone ${res.zone}`}
        </button>
      </div>
    </>
  );
}

export function OpsInspector({
  snapshot,
  onOpenInCommand,
  onOverride,
}: {
  snapshot: OpsSnapshot;
  onOpenInCommand?: (kind: 'incident' | 'resource', id: string) => void;
  onOverride?: () => void;
}) {
  const selection = useOpsStore((s) => s.selection);
  if (!selection) return null;

  // Context details sit inside the map viewport, below the compact toolbar.
  return (
    <div
      className="pointer-events-auto absolute right-2 top-2 z-20 w-64 max-h-[54%] overflow-y-auto"
      data-testid="ops-inspector"
    >
      <OpsCard>
        {selection.kind === 'incident' ? (
          (() => {
            const inc = snapshot.incidents.find((i) => i.incident_id === selection.id);
            return inc ? (
              <IncidentInspector inc={inc} decisions={snapshot.decisions} onOpenInCommand={onOpenInCommand} onOverride={onOverride} />
            ) : null;
          })()
        ) : (() => {
            const res = snapshot.resources.find((r) => r.resource_id === selection.id);
            return res ? <ResourceInspector res={res} incidents={snapshot.incidents} onOpenInCommand={onOpenInCommand} /> : null;
          })()}
      </OpsCard>
    </div>
  );
}
