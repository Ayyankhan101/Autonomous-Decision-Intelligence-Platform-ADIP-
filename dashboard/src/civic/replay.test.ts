import { describe, expect, it } from 'vitest';
import { buildGraph, finalize, nearest, routeOnGraph, type Graph } from '../components/ops/opsRouter';
import { buildAudit, decisionReasons, dispatchPlan, lastStage, previewDecision, project, runChecks, scenarios, stageAt, stages, verifyAudit } from './replay';

const accident = scenarios[0];
const graph = buildGraph();
const base = accident.fleet[0];
const report = accident.reports[0];
const from = nearest(graph, project(base.lat, base.lon));
const to = nearest(graph, project(report.lat, report.lon));

function referenceCost(g: Graph, start: number, end: number) {
  const dist = Array<number>(g.nodes.length).fill(Infinity);
  dist[start] = 0;
  for (let i = 1; i < g.nodes.length; i++) {
    let changed = false;
    for (const [source, edges] of g.adj.entries()) {
      for (const edge of edges) {
        const cost = dist[source] + edge.w;
        if (cost < dist[edge.to]) {
          dist[edge.to] = cost;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  return dist[end];
}

describe('Civic fixture replay', () => {
  it('shows the gate-driven priority separately from the advisory proposal', () => {
    expect(accident.decision.laya?.suggested_priority).toBe('CRITICAL');
    expect(accident.decision.priority).toBe('HIGH');
    expect(accident.decision.matched_rules).toContain('R-INV-5-CRITICAL-NEEDS-TWO-SIGNALS-01');
  });

  it('switches to A-02 with A-01 offline and isolates previews', () => {
    const baseline = JSON.stringify(accident);
    expect(previewDecision(accident, ['A-01'])?.assigned_resource_ids).toEqual(['A-02']);
    expect(previewDecision(accident, ['A-02', 'A-01'])?.state).toBe('HOLD_FOR_HUMAN');
    expect(dispatchPlan(accident).unit?.resource_id).toBe('A-01');
    expect(JSON.stringify(accident)).toBe(baseline);
  });

  it.each(['exhausted', 'conflict'])('blocks route and arrival for %s', (id) => {
    const scenario = scenarios.find((item) => item.id === id)!;
    const plan = dispatchPlan(scenario);
    expect(scenario.decision.state).toBe('HOLD_FOR_HUMAN');
    expect(plan).toEqual({ unit: null, route: null });
    expect(lastStage(scenario, plan)).toBe(4);
  });

  it('has a connected route for each approved scenario', () => {
    for (const scenario of scenarios.filter(({ decision }) => decision.state === 'AUTO_APPROVED')) {
      const plan = dispatchPlan(scenario);
      expect((plan.route?.km ?? 0) > 0, scenario.id).toBe(true);
      expect(lastStage(scenario, plan)).toBe(6);
    }
  });

  it('returns no routing path on disconnected roads, even with an assigned unit', () => {
    const disconnected = { nodes: [graph.nodes[from], graph.nodes[to]], adj: [[], []] };
    expect(routeOnGraph(disconnected, 0, 1)).toBeNull();
    expect(dispatchPlan(accident, disconnected)).toMatchObject({ unit: { resource_id: 'A-01' }, route: null });
  });

  it('matches Bellman–Ford on the bundled route and only traverses graph edges', () => {
    const path = routeOnGraph(graph, from, to)!;
    const indices = path.map((point) => nearest(graph, point));
    expect(indices[0]).toBe(from);
    expect(indices.at(-1)).toBe(to);
    for (let i = 1; i < indices.length; i++) {
      expect(graph.adj[indices[i - 1]].some((edge) => edge.to === indices[i])).toBe(true);
    }
    expect(finalize(path)?.total).toBeCloseTo(referenceCost(graph, from, to), 9);
  });

  it('replays the same evidence, slices at the reached stage and detects edits', async () => {
    const plan = dispatchPlan(accident);
    stages.forEach(({ time }, index) => {
      expect(stageAt(time - 1)).toBe(index - 1);
      expect(stageAt(time)).toBe(index);
    });
    const journal = await buildAudit(accident, plan, 6);
    expect(journal).toEqual(await buildAudit(accident, dispatchPlan(accident), 6));
    expect(await buildAudit(accident, plan, 2)).toEqual(journal.slice(0, 3));
    expect(await buildAudit(accident, plan, 6, journal.slice(0, 3))).toEqual(journal);
    expect(await verifyAudit(journal)).toMatchObject({ ok: true, checked: 7 });
    expect(await verifyAudit(journal.slice(1))).toMatchObject({ ok: false, failure: 1 });
    journal[3].detail += ' altered';
    expect(await verifyAudit(journal)).toMatchObject({ ok: false, failure: 4 });
  });

  it('records the second report at validation and gives the actual conflict reason', async () => {
    const conflict = scenarios.find(({ id }) => id === 'conflict')!;
    const [first, validated] = await buildAudit(conflict, dispatchPlan(conflict), 1);
    expect(first.detail).not.toContain(conflict.reports[1].source);
    expect(validated.detail).toContain(conflict.reports[1].source);
    expect(decisionReasons(conflict.decision, conflict.fleet).join(' ')).toContain('different locations');
    expect(decisionReasons(conflict.decision, conflict.fleet).join(' ')).not.toContain('No fixture ambulance');
    expect(previewDecision(conflict, ['A-01', 'A-02'])?.state).toBe('HOLD_FOR_HUMAN');
  });

  it('executes every published demo check successfully', async () => {
    expect((await runChecks()).filter(({ passed }) => !passed)).toEqual([]);
  });
});
