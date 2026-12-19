import { useEffect, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import { entityPos, type OpsSnapshot } from './opsData';
import { SceneStore, createOpsStore, MIN_ZOOM, MAX_ZOOM } from './opsStore';
import { OpsScene } from './OpsScene';

function ContextGuard({ onFailure }: { onFailure: () => void }) {
  const canvas = useThree(s => s.gl.domElement);
  useEffect(() => {
    canvas.addEventListener('webglcontextlost', onFailure);
    return () => canvas.removeEventListener('webglcontextlost', onFailure);
  }, [canvas, onFailure]);
  return null;
}

interface Props {
  snapshot: OpsSnapshot;
  selectedId?: string;
  onSelect: (id: string) => void;
  onFailure: () => void;
}

export default function DispatchScene({ snapshot, selectedId, onSelect, onFailure }: Props) {
  const [supported] = useState(() => {
    try {
      const gl = document.createElement('canvas').getContext('webgl2');
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      return !!gl;
    } catch { return false; }
  });
  useEffect(() => { if (!supported) onFailure(); }, [supported, onFailure]);
  const [store] = useState(() => {
    const scene = createOpsStore();
    scene.setState({ themeName: 'light' });
    return scene;
  });
  const { setHtmlHost, zoomIn, zoomOut, resetView } = store.getState();
  const incident = snapshot.incidents.find(i => i.incident_id === selectedId);
  const point = incident && entityPos(incident.lat, incident.lon, incident.zone, incident.incident_id);
  const x = point?.x;
  const z = point?.z;
  useEffect(() => {
    store.setState({ selection: selectedId ? { kind: 'incident', id: selectedId } : null,
      focusPoint: x != null && z != null ? { x, z } : null });
  }, [store, selectedId, x, z]);

  useEffect(() => store.subscribe(({ selection }, previous) => {
    if (!selection || selection === previous.selection) return;
    const id = selection.kind === 'incident' ? selection.id :
      snapshot.resources.find(r => r.resource_id === selection.id)?.assigned_incident_id;
    if (id && id !== selectedId && snapshot.incidents.some(i => i.incident_id === id && i.lifecycle !== 'resolved')) onSelect(id);
  }), [store, snapshot, selectedId, onSelect]);

  if (!supported) return null;
  return <div className="absolute inset-0" data-testid="dispatch-scene">
    <Canvas orthographic gl={{ antialias: true }} dpr={[1, 1.5]}
      camera={{ position: [23, 35, 44], zoom: 56, near: -100, far: 400 }}>
      <ContextGuard onFailure={onFailure} />
      <SceneStore.Provider value={store}>
        <OpsScene snapshot={snapshot} />
        <OrbitControls makeDefault enableDamping minZoom={MIN_ZOOM} maxZoom={MAX_ZOOM} maxPolarAngle={Math.PI * .47} />
      </SceneStore.Provider>
    </Canvas>
    <div ref={setHtmlHost} className="pointer-events-none absolute inset-0 isolate overflow-hidden" />
    <span className="scene-note">{snapshot.state?.feed_mode === 'mock' ? 'Simulated movement' : 'Illustrative positions'} · No GPS</span>
    <div className="scene-tools">
      <button aria-label="Reset map view" onClick={resetView}><LocateFixed size={16} /></button>
      <button aria-label="Zoom in" onClick={zoomIn}><Plus size={16} /></button>
      <button aria-label="Zoom out" onClick={zoomOut}><Minus size={16} /></button>
    </div>
  </div>;
}
