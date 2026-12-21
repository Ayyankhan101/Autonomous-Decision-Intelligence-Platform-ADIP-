import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { InstancedMesh, Object3D } from 'three';
import { streets } from '../../data/streets';
import { finalize, pointAlong } from './opsRouter';

// Brief, local decorative traffic on extracted street segments. No pool entities.
const lanes = streets
  .filter((way) => way.cls !== 'local')
  .flatMap((way) => {
    const track = finalize(way.pts.map(([x, z]) => ({ x, z })));
    const start = track?.path[0];
    return track &&
      start &&
      Math.abs(start.x) < 1 &&
      Math.abs(start.z) < 1 &&
      track.total > 0.15 &&
      track.total < 2
      ? [track]
      : [];
  })
  .slice(0, 12);

export function AmbientTraffic() {
  const mesh = useRef<InstancedMesh>(null);
  const placement = useRef(new Object3D());
  const elapsed = useRef(0);
  useFrame((_, delta) => {
    if (!mesh.current) return;
    elapsed.current += Math.min(delta, 0.1);
    for (const [index, lane] of lanes.entries()) {
      const fraction =
        (index * 0.381 + (elapsed.current * 0.009) / lane.total) % 1;
      const point = pointAlong(lane, lane.total * fraction);
      placement.current.position.set(
        point.x + Math.cos(point.heading) * 0.0014,
        0.001,
        point.z - Math.sin(point.heading) * 0.0014,
      );
      placement.current.rotation.y = point.heading;
      placement.current.updateMatrix();
      mesh.current.setMatrixAt(index, placement.current.matrix);
    }
    mesh.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh
      ref={mesh}
      args={[undefined, undefined, lanes.length]}
      frustumCulled={false}
    >
      <boxGeometry args={[0.00165, 0.00135, 0.004]} />
      <meshStandardMaterial color="#848b98" roughness={0.43} metalness={0.2} />
    </instancedMesh>
  );
}
