import React, { useMemo } from 'react';

export interface RoadSegmentProps {
  points: [number, number, number][];
  width?: number;
  dashSpacing?: number;
  color?: string;
  markingColor?: string;
  curbColor?: string;
  showMarkings?: boolean;
  showCurbs?: boolean;
}

interface SegmentDescriptor {
  key: string;
  mx: number;
  my: number;
  mz: number;
  length: number;
  heading: number;
}

interface PointDescriptor {
  key: string;
  x: number;
  y: number;
  z: number;
}

const DEFAULT_WIDTH = 4;
const DEFAULT_DASH_SPACING = 3;

/**
 * Vendored + adapted from city-simulator's `Street`.
 * Instead of a fixed { length, isHorizontal } axis, this renders an arbitrary
 * ground polyline so it can visualise edges of the `sim/roadNetwork` graph.
 * Presentation only — no simulation logic lives here.
 */
export const RoadSegment: React.FC<RoadSegmentProps> = ({
  points,
  width = DEFAULT_WIDTH,
  dashSpacing = DEFAULT_DASH_SPACING,
  color = '#2c2c2c',
  markingColor = '#e6e6e6',
  curbColor = '#6b7280',
  showMarkings = true,
  showCurbs = true,
}) => {
  const segments: SegmentDescriptor[] = useMemo(() => {
    const out: SegmentDescriptor[] = [];
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      const dx = b[0] - a[0];
      const dz = b[2] - a[2];
      const length = Math.hypot(dx, dz);
      if (length < 1e-4) continue;
      out.push({
        key: `seg-${i}`,
        mx: (a[0] + b[0]) / 2,
        my: (a[1] + b[1]) / 2,
        mz: (a[2] + b[2]) / 2,
        length,
        heading: Math.atan2(dx, dz),
      });
    }
    return out;
  }, [points]);

  const vertexPoints: PointDescriptor[] = useMemo(
    () =>
      points.map((p, i) => ({ key: `pt-${i}`, x: p[0], y: p[1], z: p[2] })),
    [points],
  );

  return (
    <group>
      {segments.map((seg) => {
        const dashCount = showMarkings ? Math.max(0, Math.floor(seg.length / dashSpacing)) : 0;
        const sidewalkOffset = width / 2 + 0.35;
        return (
          <group key={seg.key} position={[seg.mx, seg.my, seg.mz]} rotation={[0, seg.heading, 0]}>
            {/* Road surface */}
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[width, seg.length]} />
              <meshStandardMaterial color={color} roughness={0.95} metalness={0.02} />
            </mesh>

            {/* Center line dashes */}
            {Array.from({ length: dashCount }).map((_, i) => (
              <mesh
                key={`dash-${i}`}
                position={[0, 0.011, (i - dashCount / 2 + 0.5) * dashSpacing]}
                rotation={[-Math.PI / 2, 0, 0]}
              >
                <planeGeometry args={[0.15, dashSpacing * 0.5]} />
                <meshStandardMaterial color={markingColor} roughness={0.8} />
              </mesh>
            ))}

            {/* Sidewalks / curbs */}
            {showCurbs &&
              [-sidewalkOffset, sidewalkOffset].map((x) => (
                <mesh key={`curb-${x}`} position={[x, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                  <planeGeometry args={[0.6, seg.length]} />
                  <meshStandardMaterial color={curbColor} roughness={1} />
                </mesh>
              ))}
          </group>
        );
      })}

      {/* Vertex caps smooth the joints where edges bend */}
      {vertexPoints.map((p) => (
        <mesh
          key={p.key}
          position={[p.x, p.y + 0.005, p.z]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <circleGeometry args={[width / 2, 16]} />
          <meshStandardMaterial color={color} roughness={0.95} metalness={0.02} />
        </mesh>
      ))}
    </group>
  );
};
