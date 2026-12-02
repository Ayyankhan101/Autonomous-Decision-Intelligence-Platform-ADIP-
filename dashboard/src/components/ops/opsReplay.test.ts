import { describe, expect, it } from 'vitest';
import type { DecisionRecord, IncidentRecord, Resource } from '../../types/api';
import { replayBounds, replayBundle, timelineEvents } from './opsReplay';
import type { OpsSnapshot } from './opsData';

// Fixed sim clock: t0 = 2026-01-01T09:00:00Z
const T0 = '2026-01-01T09:00:00Z';
const at = (min: number) => new Date(Date.parse(T0) + min * 60_000).toISOString();

function mkIncident(over: Partial<IncidentRecord> = {}): IncidentRecord {
  return {
    incident_id: 'INC-1',
    incident_type: 'fire',
    zone: 'central',
    lifecycle: 'active',
    validation_status: 'valid',
    first_seen_simulated: T0,
    latest_simulated: at(60),
    source_ids: ['s1'],
    report_count: 1,
    assigned_resource_ids: ['RES-1'],
    ...over,
  };
}

function mkDecision(over: Partial<DecisionRecord> = {}): DecisionRecord {
  return {
    decision_id: 'DEC-1',
    incident_id: 'INC-1',
    state: 'AUTO_APPROVED',
    priority: 'HIGH',
    policy_id: 'p',
    policy_version: '1',
    matched_rules: [],
    signals: {} as never,
    recommended_resources: [],
    assigned_resource_ids: [],
    available_resource_ids: [],
    reasons: [],
    decision_time_simulated: at(10),
    dry_run: false,
    ...over,
  };
}

function mkResource(over: Partial<Resource> = {}): Resource {
  return {
    resource_id: 'RES-1',
    type: 'ambulance',
    zone: 'central',
    status: 'busy',
    assigned_incident_id: 'INC-1',
    ...over,
  };
}

const BUNDLE: OpsSnapshot = {
  state: {
    simulated_time: at(60),
    running: true,
    session_seed: 1,
    scenario_seed: 1,
    incident_count: 2,
    decision_count: 2,
    open_incident_count: 2,
    available_resources: {
      ambulance: 0,
      fire_truck: 0,
      police_unit: 0,
      flood_response_unit: 0,
      traffic_management_unit: 0,
    },
    laya_mode: 'mock',
  },
  incidents: [
    mkIncident({ incident_id: 'INC-1', first_seen_simulated: T0, latest_simulated: at(60), lifecycle: 'active', zone: 'central' }),
    mkIncident({ incident_id: 'INC-2', first_seen_simulated: at(30), latest_simulated: at(60), lifecycle: 'detected', zone: 'south' }),
  ],
  decisions: [
    mkDecision({ decision_id: 'DEC-1', incident_id: 'INC-1', decision_time_simulated: at(10) }),
    mkDecision({ decision_id: 'DEC-2', incident_id: 'INC-2', decision_time_simulated: at(40), state: 'HOLD_FOR_HUMAN' }),
  ],
  resources: [mkResource()],
  auditEntries: [],
};

describe('replayBounds', () => {
  it('min from first_seen/decision, max from latest/decision', () => {
    const b = replayBounds(BUNDLE);
    expect(b.t0).toBe(Date.parse(T0));
    expect(b.span).toBe(60 * 60); // latest = at(60min)
  });

  it('empty bundle → zero span', () => {
    const b = replayBounds({ state: null, incidents: [], decisions: [], resources: [], auditEntries: [] });
    expect(b.t0).toBe(0);
    expect(b.span).toBe(0);
  });
});

describe('timelineEvents', () => {
  it('includes incident detections + decisions sorted by time', () => {
    const evs = timelineEvents(BUNDLE);
    // INC-1 @0, INC-2 @30m=1800s, DEC-1 @600s, DEC-2 @2400s
    expect(evs.map((e) => [e.id, e.tSec]).sort((a, b) => (a[1] as number) - (b[1] as number))).toEqual(
      expect.arrayContaining([
        ['INC-1', 0],
        ['INC-2', 1800],
      ]),
    );
    const decisions = evs.filter((e) => e.kind === 'decision');
    expect(decisions.map((d) => d.tSec)).toEqual([600, 2400]); // sorted
  });
});

describe('replayBundle visibility', () => {
  it('hides incidents detected after T', () => {
    const at1 = replayBundle(BUNDLE, 1); // 1 s in: INC-2 not yet seen
    expect(at1.incidents.map((i) => i.incident_id)).toEqual(['INC-1']);
  });

  it('hides decisions made after T', () => {
    const at1 = replayBundle(BUNDLE, 1);
    expect(at1.decisions).toHaveLength(0);
    const at600 = replayBundle(BUNDLE, 600);
    expect(at600.decisions.map((d) => d.decision_id)).toEqual(['DEC-1']);
  });
});

describe('lifecycle interpolation (D.5 stage = round(p·currentIdx))', () => {
  it('interpolates detected→validated→prioritized on the way to active', () => {
    // INC-1: current stage active (idx 4), window 0..60min
    const half = replayBundle(BUNDLE, 30 * 60);
    const i1 = half.incidents.find((i) => i.incident_id === 'INC-1')!;
    // p=0.5 → round(0.5*4)=2 → 'prioritized'
    expect(i1.lifecycle).toBe('prioritized');
  });

  it('late T ⇒ actual stage (no interpolation past latest)', () => {
    const end = replayBundle(BUNDLE, 60 * 60);
    const i1 = end.incidents.find((i) => i.incident_id === 'INC-1')!;
    expect(i1.lifecycle).toBe('active');
  });

  it('T ≥ span keeps everything at actual stages', () => {
    const end = replayBundle(BUNDLE, 10 * 60 * 60);
    expect(end.incidents.map((i) => i.lifecycle)).toEqual(
      expect.arrayContaining(['active', 'detected']),
    );
  });
});

describe('resource status derivation at T', () => {
  it('offline stays offline', () => {
    const b: OpsSnapshot = {
      ...BUNDLE,
      resources: [mkResource({ status: 'offline', assigned_incident_id: 'INC-1' })],
    };
    const v = replayBundle(b, 3600);
    expect(v.resources[0].status).toBe('offline');
  });

  it('busy while the incident lifecycle at T is active', () => {
    const v = replayBundle(BUNDLE, 3600);
    expect(v.resources[0].status).toBe('busy');
  });

  it('assigned (not busy) when incident at T is not yet active', () => {
    const b: OpsSnapshot = {
      ...BUNDLE,
      incidents: [
        mkIncident({ incident_id: 'INC-1', first_seen_simulated: T0, latest_simulated: at(60), lifecycle: 'prioritized' }),
      ],
    };
    const v = replayBundle(b, 3600);
    expect(v.resources[0].status).toBe('assigned');
  });

  it('available when assigned incident does not exist yet at T', () => {
    const b: OpsSnapshot = {
      ...BUNDLE,
      resources: [mkResource()],
      incidents: [],
    };
    const v = replayBundle(b, 0);
    expect(v.resources[0].status).toBe('available');
  });
});

describe('clock freeze (state)', () => {
  it('simulated_time = T and running = false', () => {
    const tSec = 17 * 60;
    const v = replayBundle(BUNDLE, tSec);
    expect(v.state!.running).toBe(false);
    expect(v.state!.simulated_time).toBe(new Date(Date.parse(T0) + tSec * 1000).toISOString());
  });

  it('counts reflect the reconstructed window', () => {
    const v = replayBundle(BUNDLE, 1);
    expect(v.state!.incident_count).toBe(1);
    expect(v.state!.decision_count).toBe(0);
    expect(v.state!.open_incident_count).toBe(1);
  });
});
