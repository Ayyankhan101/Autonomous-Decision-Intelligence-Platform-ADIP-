/**
 * Bottom-center minimap (D.7): SVG TACMAP viewBox "-17 -17 34 34" — street
 * polylines, zone pads (click = focus, heat-colored when heatOn), unit
 * squares, incident dots, assignment edges.
 */
import { memo } from 'react';
import type { IncidentRecord, Resource } from '../../types/api';
import type { OpsSnapshot } from './opsData';
import {
  entityPos,
  PRIORITY_META,
  RESOURCE_STATUS_META,
  decisionStateMeta,
  zoneCentroidXZ,
} from './opsData';
import { useOpsStore } from './opsStore';
import { PESHAWAR_ROADS, ROAD_WIDTH } from '../../data/peshawarRoads';
import { ZONE_GEO } from '../../data/peshawarZones';
import { latestDecisionByIncident } from '../../lib/decisions';

const CLS_SLUG: Record<string, string> = {
  motorway: 'mwd',
  trunk: 'trk',
  primary: 'pri',
  secondary: 'sec',
  tertiary: 'ter',
};

// Road geometry never changes: precompute the SVG attributes once at module load and
// memoize the layer so poll-driven re-renders of the minimap skip ~all of it.
const ROAD_LINES = PESHAWAR_ROADS.map((w) => ({
  id: w.id,
  points: w.pts.map(([x, z]) => `${x},${z}`).join(' '),
  strokeWidth: Math.max(0.06, ROAD_WIDTH[w.cls] * 0.35),
  className: CLS_SLUG[w.cls],
}));

const MinimapRoads = memo(function MinimapRoads() {
  return (
    <>
      {ROAD_LINES.map((r) => (
        <polyline
          key={r.id}
          points={r.points}
          fill="none"
          stroke="rgba(100,116,139,0.55)"
          strokeWidth={r.strokeWidth}
          className={r.className}
          pointerEvents="none"
        />
      ))}
    </>
  );
});

function zoneOpenCounts(incidents: IncidentRecord[]): Record<string, number> {
  const m: Record<string, number> = {};
  for (const i of incidents) {
    if (i.lifecycle === 'resolved') continue;
    m[i.zone] = (m[i.zone] ?? 0) + 1;
  }
  return m;
}

function heatColor(n: number): string {
  const t = Math.min(1, n / 4);
  const lerp = (a: number, b: number) => Math.round(a + (b - a) * t);
  return `rgb(${lerp(226, 244)},${lerp(232, 63)},${lerp(245, 94)})`;
}

export function OpsMinimap({ snapshot }: { snapshot: OpsSnapshot }) {
  const select = useOpsStore((s) => s.select);
  const selection = useOpsStore((s) => s.selection);
  const zoneFocus = useOpsStore((s) => s.zoneFocus);
  const setZoneFocus = useOpsStore((s) => s.setZoneFocus);
  const heatOn = useOpsStore((s) => s.heatOn);
  const focusAt = useOpsStore((s) => s.focusAt);
  const layers = useOpsStore((s) => s.layers);
  const resourceTypes = useOpsStore((s) => s.resourceTypes);

  const open = zoneOpenCounts(snapshot.incidents);
  const latest = latestDecisionByIncident(snapshot.decisions);

  const assignedEdges = snapshot.resources
    .filter((r) => r.assigned_incident_id && r.status !== 'offline')
    .map((r) => {
      const inc = snapshot.incidents.find((i) => i.incident_id === r.assigned_incident_id);
      if (!inc) return null;
      const u = entityPos(r.lat, r.lon, r.zone, r.resource_id);
      const p = entityPos(inc.lat, inc.lon, inc.zone, inc.incident_id);
      const d = latest.get(inc.incident_id);
      const color = d ? decisionStateMeta(d.state).color : '#f59e0b';
      return { u, p, color, key: r.resource_id };
    })
    .filter(Boolean) as Array<{ u: { x: number; z: number }; p: { x: number; z: number }; color: string; key: string }>;

  return (
    <div
      className={`pointer-events-auto absolute bottom-3 left-1/2 z-20 -translate-x-1/2 rounded-lg border border-slate-300/60 bg-white/75 p-1 shadow-lg backdrop-blur dark:border-slate-600/70 dark:bg-slate-900/65`}
      data-testid="ops-minimap"
    >
      <svg viewBox="-17 -17 34 34" className="h-24 w-24" role="img" aria-label="tacmap minimap">
        {/* zone pads */}
        {layers.zones && ZONE_GEO.map((g) => {
          const c = zoneCentroidXZ(g.id);
          const dim = zoneFocus != null && zoneFocus !== g.id;
          const fill = heatOn ? heatColor(open[g.id] ?? 0) : dim ? 'rgba(148,163,184,0.25)' : 'rgba(148,163,184,0.45)';
          return (
            <rect
              key={g.id}
              x={c.x - 5}
              y={c.z - 5}
              width={10}
              height={10}
              rx={0.6}
              fill={fill}
              stroke={dim ? 'rgba(148,163,184,0.4)' : 'rgba(100,116,139,0.8)'}
              strokeWidth={0.08}
              onClick={() => setZoneFocus(zoneFocus === g.id ? null : g.id)}
              className="cursor-pointer"
            >
              <title>{g.name}</title>
            </rect>
          );
        })}

        {/* street polylines (static data: built once, never re-rendered) */}
        <MinimapRoads />

        {/* assignment edges */}
        {assignedEdges.map((e) => (
          <line
            key={`e${e.key}`}
            x1={e.u.x}
            y1={e.u.z}
            x2={e.p.x}
            y2={e.p.z}
            stroke={e.color}
            strokeWidth={0.09}
            strokeDasharray="0.5 0.35"
            opacity={0.85}
            pointerEvents="none"
          />
        ))}

        {/* unit squares */}
        {layers.resources && snapshot.resources.filter((r) => resourceTypes[r.type]).map((r: Resource) => {
          const p = entityPos(r.lat, r.lon, r.zone, r.resource_id);
          const selected = selection?.kind === 'resource' && selection.id === r.resource_id;
          return (
            <rect
              key={r.resource_id}
              x={p.x - 0.28}
              y={p.z - 0.28}
              width={0.56}
              height={0.56}
              rx={0.08}
              fill={RESOURCE_STATUS_META[r.status].color}
              stroke={selected ? '#00e5ff' : 'none'}
              strokeWidth={selected ? 0.16 : 0}
              onClick={() => select({ kind: 'resource', id: r.resource_id })}
              className="cursor-pointer"
            >
              <title>{r.resource_id} · {r.status}</title>
            </rect>
          );
        })}

        {/* incident dots */}
        {layers.incidents && snapshot.incidents.map((i) => {
          const p = entityPos(i.lat, i.lon, i.zone, i.incident_id);
          const selected = selection?.kind === 'incident' && selection.id === i.incident_id;
          return (
            <circle
              key={i.incident_id}
              cx={p.x}
              cy={p.z}
              r={selected ? 0.5 : 0.34}
              fill={PRIORITY_META[(latest.get(i.incident_id)?.priority ?? 'MEDIUM')].color}
              stroke={selected ? '#00e5ff' : i.lifecycle === 'resolved' ? 'rgba(100,116,139,0.7)' : 'none'}
              strokeWidth={0.12}
              opacity={i.lifecycle === 'resolved' ? 0.55 : 1}
              onClick={() => select({ kind: 'incident', id: i.incident_id })}
              className="cursor-pointer"
            >
              <title>{i.incident_id}</title>
            </circle>
          );
        })}

        {/* click empty space = reset focus */}
        <rect
          x={-17}
          y={-17}
          width={34}
          height={34}
          fill="transparent"
          onClick={(e) => {
            if (e.target === e.currentTarget) focusAt(0, 0);
          }}
        />
      </svg>
      <div className="px-1 pb-0.5 text-center font-mono text-[7px] uppercase tracking-widest text-slate-400">
        TACMAP · {heatOn ? 'HEAT' : 'LIVE'}
      </div>
    </div>
  );
}
