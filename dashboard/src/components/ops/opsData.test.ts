import { describe, expect, it } from 'vitest';
import type { IncidentRecord, Resource } from '../../types/api';
import {
  DEMO_SNAPSHOT,
  deriveKpis,
  INCIDENT_TYPE_LABEL,
  LIFECYCLE_STAGES,
  lifecycleIndex,
  matchesSearch,
  RESOURCE_TYPE_LABEL,
  entityPos,
} from './opsData';

function inc(over: Partial<IncidentRecord>): IncidentRecord {
  return {
    incident_id: 'i',
    incident_type: 'fire',
    zone: 'central',
    lifecycle: 'detected',
    validation_status: 'valid',
    first_seen_simulated: '2026-01-01T00:00:00Z',
    latest_simulated: '2026-01-01T00:00:00Z',
    source_ids: ['s1'],
    report_count: 1,
    assigned_resource_ids: [],
    ...over,
  };
}

function res(over: Partial<Resource>): Resource {
  return {
    resource_id: 'r',
    type: 'ambulance',
    zone: 'central',
    status: 'available',
    ...over,
  };
}

describe('lifecycle order', () => {
  it('exposes exactly 6 stages in order', () => {
    expect(LIFECYCLE_STAGES).toEqual([
      'detected',
      'validated',
      'prioritized',
      'resource_assigned',
      'active',
      'resolved',
    ]);
  });

  it('lifecycleIndex round-trips and maps unknown → 0', () => {
    LIFECYCLE_STAGES.forEach((s, i) => expect(lifecycleIndex(s)).toBe(i));
    expect(lifecycleIndex('bogus')).toBe(0);
    expect(lifecycleIndex('')).toBe(0);
    expect(lifecycleIndex(undefined)).toBe(0);
    expect(lifecycleIndex(null)).toBe(0);
  });
});

describe('deriveKpis', () => {
  it('counts open incidents (non-resolved)', () => {
    const k = deriveKpis(
      [inc({ incident_id: 'a', lifecycle: 'active' }), inc({ incident_id: 'b', lifecycle: 'resolved' }), inc({ incident_id: 'c' })],
      [],
      [],
    );
    expect(k.openIncidents).toBe(2);
  });

  it('units on scene = busy + assigned-with-incident', () => {
    const k = deriveKpis([], [], [
      res({ resource_id: 'r1', status: 'busy' }),
      res({ resource_id: 'r2', status: 'assigned', assigned_incident_id: 'i1' }),
      res({ resource_id: 'r3', status: 'assigned', assigned_incident_id: null }),
      res({ resource_id: 'r4', status: 'available' }),
      res({ resource_id: 'r5', status: 'offline' }),
    ]);
    expect(k.unitsOnScene).toBe(2);
  });

  it('auto-approval rate is null with zero decisions, else fraction', () => {
    expect(deriveKpis([], [], []).autoApprovalRate).toBeNull();
    const k = deriveKpis(
      [],
      [
        { decision_id: 'd1', incident_id: 'i', state: 'AUTO_APPROVED', priority: 'HIGH', policy_id: 'p', policy_version: '1', matched_rules: [], signals: {} as never, recommended_resources: [], assigned_resource_ids: [], available_resource_ids: [], reasons: [], decision_time_simulated: '', dry_run: false },
        { decision_id: 'd2', incident_id: 'i', state: 'HOLD_FOR_HUMAN', priority: 'HIGH', policy_id: 'p', policy_version: '1', matched_rules: [], signals: {} as never, recommended_resources: [], assigned_resource_ids: [], available_resource_ids: [], reasons: [], decision_time_simulated: '', dry_run: false },
        { decision_id: 'd3', incident_id: 'i', state: 'AUTO_APPROVED', priority: 'HIGH', policy_id: 'p', policy_version: '1', matched_rules: [], signals: {} as never, recommended_resources: [], assigned_resource_ids: [], available_resource_ids: [], reasons: [], decision_time_simulated: '', dry_run: false },
      ],
      [],
    );
    expect(k.autoApprovalRate).toBeCloseTo(2 / 3);
  });

  it('guardrail holds counts DISTINCT incidents (not decisions)', () => {
    const k = deriveKpis(
      [],
      [
        { decision_id: 'd1', incident_id: 'i1', state: 'HOLD_FOR_HUMAN', priority: 'HIGH', policy_id: 'p', policy_version: '1', matched_rules: [], signals: {} as never, recommended_resources: [], assigned_resource_ids: [], available_resource_ids: [], reasons: [], decision_time_simulated: '', dry_run: false },
        { decision_id: 'd2', incident_id: 'i1', state: 'CONTENTION_ESCALATION', priority: 'HIGH', policy_id: 'p', policy_version: '1', matched_rules: [], signals: {} as never, recommended_resources: [], assigned_resource_ids: [], available_resource_ids: [], reasons: [], decision_time_simulated: '', dry_run: false },
        { decision_id: 'd3', incident_id: 'i2', state: 'REJECTED_INPUT', priority: 'HIGH', policy_id: 'p', policy_version: '1', matched_rules: [], signals: {} as never, recommended_resources: [], assigned_resource_ids: [], available_resource_ids: [], reasons: [], decision_time_simulated: '', dry_run: false },
        { decision_id: 'd4', incident_id: 'i3', state: 'AUTO_APPROVED', priority: 'HIGH', policy_id: 'p', policy_version: '1', matched_rules: [], signals: {} as never, recommended_resources: [], assigned_resource_ids: [], available_resource_ids: [], reasons: [], decision_time_simulated: '', dry_run: false },
      ],
      [],
    );
    expect(k.guardrailHolds).toBe(2); // i1 + i2, NOT 3
  });
});

describe('matchesSearch', () => {
  it('empty/whitespace matches everything', () => {
    expect(matchesSearch('', ['ambulance'])).toBe(true);
    expect(matchesSearch('   ', ['ambulance'])).toBe(true);
  });
  it('case-insensitive substring across fields', () => {
    expect(matchesSearch('BUL', ['ambulance'])).toBe(true);
    expect(matchesSearch('fire', [null, ' brush Fire ', 42])).toBe(true);
    expect(matchesSearch('zzz', ['ambulance'])).toBe(false);
  });
  it('numbers are stringified', () => {
    expect(matchesSearch('42', [41, 421])).toBe(true);
  });
});

describe('DEMO_SNAPSHOT referential integrity', () => {
  const demo = DEMO_SNAPSHOT;
  it('has the spec shape: 5 incidents / 6 resources / 5 decisions', () => {
    expect(demo.incidents).toHaveLength(5);
    expect(demo.resources).toHaveLength(6);
    expect(demo.decisions).toHaveLength(5);
  });

  it('every decision references a live incident', () => {
    const ids = new Set(demo.incidents.map((i) => i.incident_id));
    for (const d of demo.decisions) expect(ids.has(d.incident_id)).toBe(true);
  });

  it('incident ids follow INC-000x pattern and are unique', () => {
    const ids = demo.incidents.map((i) => i.incident_id);
    for (const id of ids) expect(id).toMatch(/^INC-\d{4}$/);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('busy-assigned resources point at existing incidents', () => {
    const ids = new Set(demo.incidents.map((i) => i.incident_id));
    for (const r of demo.resources) {
      if (r.assigned_incident_id) expect(ids.has(r.assigned_incident_id)).toBe(true);
    }
  });

  it('has at least one guardrail hold and at least one AUTO', () => {
    expect(demo.decisions.some((d) => d.state === 'AUTO_APPROVED')).toBe(true);
    expect(demo.decisions.some((d) => d.state !== 'AUTO_APPROVED')).toBe(true);
  });

  it('label maps cover all demo types', () => {
    for (const i of demo.incidents) expect(INCIDENT_TYPE_LABEL[i.incident_type]).toBeTruthy();
    for (const r of demo.resources) expect(RESOURCE_TYPE_LABEL[r.type]).toBeTruthy();
  });
});

describe('entityPos projection', () => {
  it('projects lat/lon with scale 95 around Peshawar center', () => {
    const p = entityPos(34.008, 71.578, 'central', 'x');
    expect(p.x).toBeCloseTo(0);
    expect(p.z).toBeCloseTo(0);
  });
  it('falls back to jittered zone centroid without lat/lon', () => {
    const p = entityPos(null, null, 'west', 'RES-A');
    expect(p.x).not.toBeNaN();
    expect(p.z).not.toBeNaN();
    // deterministic
    expect(entityPos(null, null, 'west', 'RES-A')).toEqual(p);
  });
  it('clamps out-of-range lon/lat to viewport rim', () => {
    const p = entityPos(99, 199, 'central', 'z');
    expect(Math.abs(p.x)).toBeLessThanOrEqual(15.5);
    expect(Math.abs(p.z)).toBeLessThanOrEqual(15.5);
  });
});
