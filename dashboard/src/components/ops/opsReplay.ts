/**
 * Replay reconstruction (D.5) — honest = labelled approximate.
 * bounds = [min(first_seen/decision times), max(latest_simulated/decision times)];
 * at T: lifecycle interpolated stage = round(p·currentIdx) over the incident's
 * own detection→latest window (T ≥ last ⇒ actual stage); future incidents
 * hidden; resources derive status from assignments known at T; audit entries
 * filtered by timestamp; state clock frozen at T.
 * Pure functions — no store access, no network.
 */
import type { OpsSnapshot } from './opsData';
import { lifecycleIndex, LIFECYCLE_STAGES } from './opsData';
import type { Resource, ResourceStatus } from '../../types/api';

export interface ReplayBounds {
  /** epoch ms of earliest event */
  t0: number;
  /** replayable window in seconds (0..span) */
  span: number;
}

export type EventKind = 'incident' | 'decision' | 'resolution';

export interface TimelineEvent {
  /** seconds from t0 */
  tSec: number;
  kind: EventKind;
  id: string;
  title: string;
}

const ms = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : NaN);

export function replayBounds(snap: OpsSnapshot): ReplayBounds {
  const stamps: number[] = [];
  for (const i of snap.incidents) {
    const a = ms(i.first_seen_simulated);
    const b = ms(i.latest_simulated);
    if (!Number.isNaN(a)) stamps.push(a);
    if (!Number.isNaN(b)) stamps.push(b);
  }
  for (const d of snap.decisions) {
    const a = ms(d.decision_time_simulated);
    if (!Number.isNaN(a)) stamps.push(a);
  }
  if (!stamps.length) return { t0: 0, span: 0 };
  const t0 = Math.min(...stamps);
  const t1 = Math.max(...stamps);
  return { t0, span: Math.max(0, (t1 - t0) / 1000) };
}

/** Events for the scrubber ticks / export flash lines (decisions included). */
export function timelineEvents(snap: OpsSnapshot): TimelineEvent[] {
  const { t0 } = replayBounds(snap);
  const rel = (iso: string | null | undefined): number | null => {
    const a = ms(iso);
    return Number.isNaN(a) ? null : (a - t0) / 1000;
  };
  const out: TimelineEvent[] = [];
  for (const i of snap.incidents) {
    const t = rel(i.first_seen_simulated);
    if (t != null) {
      out.push({ tSec: t, kind: 'incident', id: i.incident_id, title: i.notes ?? i.incident_type });
    }
    if (i.lifecycle === 'resolved') {
      const b = rel(i.latest_simulated);
      if (b != null) {
        out.push({ tSec: b, kind: 'resolution', id: i.incident_id, title: `resolved ${i.incident_id}` });
      }
    }
  }
  for (const d of snap.decisions) {
    const t = rel(d.decision_time_simulated);
    if (t != null) {
      out.push({ tSec: t, kind: 'decision', id: d.decision_id, title: `${d.state} ${d.incident_id}` });
    }
  }
  return out.sort((a, b) => a.tSec - b.tSec);
}

/** Materialize the bundle at tSec. Incidents appear from first_seen; lifecycle
 *  interpolates linearly within [first_seen, latest]; T ≥ latest ⇒ the actual
 *  stage. Decision clock, resource states, audit trail all respect T. */
export function replayBundle(snap: OpsSnapshot, tSec: number): OpsSnapshot {
  const { t0 } = replayBounds(snap);
  const T = t0 + Math.max(0, tSec) * 1000;

  const staged = new Map<string, number>(); // incident_id → interpolated stage idx
  const incidents: OpsSnapshot['incidents'] = [];
  for (const inc of snap.incidents) {
    const first = ms(inc.first_seen_simulated);
    const last = ms(inc.latest_simulated);
    if (Number.isNaN(first) || first > T) continue; // not yet detected
    const curIdx = lifecycleIndex(inc.lifecycle);
    let idx: number;
    if (Number.isNaN(last) || T >= last) {
      idx = curIdx;
    } else {
      const p = Math.max(0, Math.min(1, (T - first) / Math.max(1, last - first)));
      idx = Math.round(p * curIdx);
    }
    staged.set(inc.incident_id, idx);
    const lifecycle = LIFECYCLE_STAGES[idx];
    incidents.push(lifecycle === inc.lifecycle ? inc : { ...inc, lifecycle });
  }

  const decisions = snap.decisions.filter((d) => {
    const t = ms(d.decision_time_simulated);
    return !Number.isNaN(t) && t <= T;
  });

  // resource status derivation at T: real state preserved when nothing is known;
  // offline stays offline; known assignments ride the interpolated lifecycle
  const knownIncident = new Map(incidents.map((i) => [i.incident_id, i]));
  const resources: Resource[] = snap.resources.map((r) => {
    if (r.status === 'offline') return r;
    if (!r.assigned_incident_id) return r;
    const visible = knownIncident.get(r.assigned_incident_id);
    if (!visible) {
      // unknown incident at T (not in the bundle or not yet detected) ⇒ available
      return { ...r, status: 'available' as ResourceStatus };
    }
    const at: ResourceStatus = visible.lifecycle === 'active' ? 'busy' : 'assigned';
    return { ...r, status: at };
  });

  const auditEntries = snap.auditEntries.filter((a) => {
    const t = ms(a.timestamp);
    return !Number.isNaN(t) && t <= T;
  });

  const state = snap.state
    ? {
        ...snap.state,
        simulated_time: new Date(T).toISOString(),
        running: false,
        incident_count: incidents.length,
        open_incident_count: incidents.filter(
          (i) => i.lifecycle !== 'resolved',
        ).length,
        decision_count: decisions.length,
      }
    : null;

  return { state, incidents, decisions, resources, auditEntries };
}
