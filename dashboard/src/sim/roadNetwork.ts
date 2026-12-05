import { getZoneCenterPos } from '../components/city3d/cityCoords';
import type { Zone } from '../types/api';

/**
 * Pure TS road graph for the 3D city. No JSX, no network — geometry + pathfinding
 * only. The presentation layer (`CityRoadNetwork`) renders `edges[].polyline`,
 * and Phase 6 `sim/dispatch` routes vehicles along `findPath()` results.
 */

export const ROAD_EDGE_HEIGHT = 0.04;

export interface RoadNode {
  id: Zone;
  label: string;
  pos: [number, number, number];
}

export interface RoadEdge {
  id: string;
  name: string;
  from: Zone;
  to: Zone;
  /** Ordered control points (x, y, z) from `from` to `to`. */
  polyline: [number, number, number][];
  length: number;
}

export interface RoadArc {
  edgeId: string;
  to: Zone;
  weight: number;
}

export interface RoadNetwork {
  nodes: RoadNode[];
  edges: RoadEdge[];
  nodeById: Map<Zone, RoadNode>;
  adjacency: Map<Zone, RoadArc[]>;
}

export interface RoadPath {
  nodes: Zone[];
  edges: string[];
  distance: number;
}

const NODE_LABELS: Record<Zone, string> = {
  central: 'Central Core',
  north: 'North Sector',
  south: 'South District',
  east: 'East Corridor',
  west: 'West Sector',
};

function polylineLength(points: [number, number, number][]): number {
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    total += Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][2] - points[i][2]);
  }
  return total;
}

function mid(
  a: [number, number, number],
  b: [number, number, number],
  dx = 0,
  dz = 0,
): [number, number, number] {
  return [(a[0] + b[0]) / 2 + dx, ROAD_EDGE_HEIGHT, (a[2] + b[2]) / 2 + dz];
}

export function buildRoadNetwork(): RoadNetwork {
  const zoneIds: Zone[] = ['central', 'north', 'south', 'east', 'west'];

  const nodes: RoadNode[] = zoneIds.map((id) => ({
    id,
    label: NODE_LABELS[id],
    pos: getZoneCenterPos(id, 0),
  }));

  const nodeById = new Map(nodes.map((n) => [n.id, n] as const));
  const at = (id: Zone) => nodeById.get(id)!.pos;

  const c = at('central');
  const n = at('north');
  const s = at('south');
  const e = at('east');
  const w = at('west');

  const raw: Omit<RoadEdge, 'length'>[] = [
    {
      id: 'corridor-west',
      name: 'University & Khyber Road (Central ↔ West)',
      from: 'central',
      to: 'west',
      polyline: [c, mid(c, w, 0, -0.4), w],
    },
    {
      id: 'corridor-north',
      name: 'Nowshera & GT Road (Central ↔ North)',
      from: 'central',
      to: 'north',
      polyline: [c, mid(c, n, 0.3, 0), n],
    },
    {
      id: 'corridor-east',
      name: 'Mardan & Charsadda Road (Central ↔ East)',
      from: 'central',
      to: 'east',
      polyline: [c, mid(c, e, 0, 0.2), e],
    },
    {
      id: 'corridor-south',
      name: 'Bara & Hayatabad Road (Central ↔ South)',
      from: 'central',
      to: 'south',
      polyline: [c, mid(c, s, -0.3, 0), s],
    },
    {
      id: 'ring-ne',
      name: 'Peshawar Outer Ring Road (North ↔ East)',
      from: 'north',
      to: 'east',
      polyline: [n, mid(n, e, 1.0, 0), e],
    },
    {
      id: 'ring-es',
      name: 'Peshawar Outer Ring Road (East ↔ South)',
      from: 'east',
      to: 'south',
      polyline: [e, mid(e, s, 0, 1.2), s],
    },
    {
      id: 'ring-sw',
      name: 'Peshawar Outer Ring Road (South ↔ West)',
      from: 'south',
      to: 'west',
      polyline: [s, mid(s, w, -1.0, 0), w],
    },
    {
      id: 'ring-wn',
      name: 'Peshawar Outer Ring Road (West ↔ North)',
      from: 'west',
      to: 'north',
      polyline: [w, mid(w, n, 0, -1.2), n],
    },
  ];

  const edges: RoadEdge[] = raw.map((edge) => ({
    ...edge,
    length: polylineLength(edge.polyline),
  }));

  // Undirected adjacency — every edge is traversable both ways.
  const adjacency = new Map<Zone, RoadArc[]>();
  for (const node of nodes) adjacency.set(node.id, []);
  for (const edge of edges) {
    adjacency.get(edge.from)!.push({ edgeId: edge.id, to: edge.to, weight: edge.length });
    adjacency.get(edge.to)!.push({ edgeId: edge.id, to: edge.from, weight: edge.length });
  }

  return { nodes, edges, nodeById, adjacency };
}

/** Nearest graph node to an arbitrary scene position (xz distance). */
export function snapToNode(network: RoadNetwork, pos: [number, number, number]): Zone {
  let best: Zone = network.nodes[0].id;
  let bestDist = Infinity;
  for (const node of network.nodes) {
    const d = Math.hypot(node.pos[0] - pos[0], node.pos[2] - pos[2]);
    if (d < bestDist) {
      bestDist = d;
      best = node.id;
    }
  }
  return best;
}

/**
 * Shortest path between two nodes, skipping any edge listed in `closedEdgeIds`.
 * Returns null when no traversable route exists.
 */
export function findPath(
  network: RoadNetwork,
  from: Zone,
  to: Zone,
  closedEdgeIds?: ReadonlySet<string>,
): RoadPath | null {
  if (from === to) return { nodes: [from], edges: [], distance: 0 };

  const dist = new Map<Zone, number>();
  const prev = new Map<Zone, { node: Zone; edgeId: string }>();
  const visited = new Set<Zone>();
  for (const node of network.nodes) dist.set(node.id, Infinity);
  dist.set(from, 0);

  while (true) {
    let current: Zone | null = null;
    let currentDist = Infinity;
    for (const [id, d] of dist) {
      if (!visited.has(id) && d < currentDist) {
        current = id;
        currentDist = d;
      }
    }
    if (current === null) break;
    if (current === to) break;

    visited.add(current);
    for (const arc of network.adjacency.get(current) ?? []) {
      if (closedEdgeIds?.has(arc.edgeId)) continue;
      const candidate = currentDist + arc.weight;
      if (candidate < (dist.get(arc.to) ?? Infinity)) {
        dist.set(arc.to, candidate);
        prev.set(arc.to, { node: current, edgeId: arc.edgeId });
      }
    }
  }

  if ((dist.get(to) ?? Infinity) === Infinity) return null;

  const nodes: Zone[] = [to];
  const edges: string[] = [];
  let cursor: Zone = to;
  while (cursor !== from) {
    const step = prev.get(cursor);
    if (!step) return null;
    edges.unshift(step.edgeId);
    nodes.unshift(step.node);
    cursor = step.node;
  }

  return { nodes, edges, distance: dist.get(to)! };
}

/** Concatenated scene polyline for a path (used to animate dispatched vehicles). */
export function pathPolyline(network: RoadNetwork, path: RoadPath): [number, number, number][] {
  const edgeById = new Map(network.edges.map((e) => [e.id, e] as const));
  const points: [number, number, number][] = [];
  for (let i = 0; i < path.edges.length; i++) {
    const edge = edgeById.get(path.edges[i]);
    if (!edge) continue;
    // Orient the edge polyline along the travel direction of the path.
    const orientForward = edge.from === path.nodes[i];
    const oriented = orientForward ? edge.polyline : [...edge.polyline].reverse();
    for (const p of oriented) {
      const last = points[points.length - 1];
      if (last && last[0] === p[0] && last[2] === p[2]) continue;
      points.push(p);
    }
  }
  return points;
}

/**
 * Street-lamp placements along every edge, alternating either side of the road.
 * Returns scene positions; the renderer decides whether any get real lights.
 */
export function placeLamps(
  network: RoadNetwork,
  spacing = 6,
  offset = 2.6,
): [number, number, number][] {
  const lamps: [number, number, number][] = [];
  for (const edge of network.edges) {
    const pts = edge.polyline;
    let travelled = 0;
    let side = 1;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const segLen = Math.hypot(b[0] - a[0], b[2] - a[2]);
      if (segLen < 1e-4) continue;
      const ux = (b[0] - a[0]) / segLen;
      const uz = (b[2] - a[2]) / segLen;
      let local = spacing - travelled;
      while (local < segLen) {
        const x = a[0] + ux * local;
        const z = a[2] + uz * local;
        // Perpendicular offset (-uz, ux) points left of travel.
        lamps.push([x - uz * offset * side, ROAD_EDGE_HEIGHT, z + ux * offset * side]);
        side = -side;
        local += spacing;
      }
      travelled = (travelled + segLen) % spacing;
    }
  }
  return lamps;
}
