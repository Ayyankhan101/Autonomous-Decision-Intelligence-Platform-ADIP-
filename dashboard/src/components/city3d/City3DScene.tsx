import React, { Component, Suspense, useState, type ReactNode } from 'react';
import { Canvas } from '@react-three/fiber';
import { Sky } from '@react-three/drei';
import type { DecisionRecord, IncidentRecord, Resource } from '../../types/api';
import { CityGridPlane } from './CityGridPlane';
import { CityDistrictPlates } from './CityDistrictPlates';
import { CityBuildings } from './CityBuildings';
import { CityRoadNetwork } from './CityRoadNetwork';
import { CityIncidentMarkers } from './CityIncidentMarkers';
import { CityResourceMarkers } from './CityResourceMarkers';
import { CameraController } from './CameraController';
import { WebGLGuard } from './WebGLGuard';
import { SceneFallback } from './SceneFallback';
import { PlaybackDriver } from './PlaybackDriver';
import { PlaybackControls } from './PlaybackControls';
import { useSimulationUiStore } from '../../stores/simulationUiStore';
import { RotateCcw } from 'lucide-react';

interface City3DSceneProps {
  incidents: IncidentRecord[];
  decisions: DecisionRecord[];
  resources: Resource[];
  selectedIncidentId: string | null;
  onSelectIncident: (id: string) => void;
  onClearSelection?: () => void;
}

class City3DErrorBoundary extends Component<
  { children: ReactNode; renderFallback: (message: string) => ReactNode },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  render() {
    if (this.state.hasError) {
      return this.props.renderFallback(this.state.message);
    }
    return this.props.children;
  }
}

export const City3DScene: React.FC<City3DSceneProps> = ({
  incidents,
  decisions,
  resources,
  selectedIncidentId,
  onSelectIncident,
  onClearSelection,
}) => {
  const setCameraPreset = useSimulationUiStore((s) => s.setCameraPreset);
  const setActiveDistrict = useSimulationUiStore((s) => s.setActiveDistrict);
  const setSelectedIncidentId = useSimulationUiStore((s) => s.setSelectedIncidentId);

  // Bumping this key remounts both the error boundary and the canvas, which is
  // how we recover from an unrecoverable WebGL / render failure.
  const [rendererKey, setRendererKey] = useState(0);

  const resetRenderer = () => setRendererKey((k) => k + 1);

  const renderFallback = (reason: string, retry: () => void) => (
    <SceneFallback
      reason={reason}
      retry={retry}
      incidents={incidents}
      decisions={decisions}
      resources={resources}
      selectedIncidentId={selectedIncidentId}
      onSelectIncident={onSelectIncident}
    />
  );

  const handleResetCamera = () => {
    setActiveDistrict(null);
    if (onClearSelection) {
      onClearSelection();
    } else {
      setSelectedIncidentId(null);
    }
    setCameraPreset('overview');
  };

  return (
    <City3DErrorBoundary
      key={rendererKey}
      renderFallback={(message) => renderFallback(message, resetRenderer)}
    >
      <div className="w-full h-full relative overflow-hidden bg-[#bcd6ea]">
        <WebGLGuard
          fallback={(reason, retry) =>
            renderFallback(reason, () => {
              retry();
              resetRenderer();
            })
          }
        >
          {({ onCreated, canvasKey }) => (
            <Canvas
              key={canvasKey}
              onCreated={onCreated}
              camera={{ position: [0, 22, 24], fov: 48 }}
              dpr={[1, 1.75]}
              gl={{
                antialias: true,
                powerPreference: 'high-performance',
                alpha: false,
              }}
              onPointerMissed={() => {
                setActiveDistrict(null);
              }}
            >
              <color attach="background" args={['#bcd6ea']} />
              <fog attach="fog" args={['#cfe0ee', 80, 220]} />

              {/* Daylight Rig — procedural sky + sun, no HDRI/CDN dependency */}
              <Sky sunPosition={[100, 45, 60]} turbidity={6} rayleigh={1.2} mieCoefficient={0.005} />
              <hemisphereLight args={['#bcd6ea', '#3f6d3a', 0.7]} />
              <ambientLight color="#dfeaff" intensity={0.35} />
              <directionalLight
                position={[60, 80, 40]}
                color="#fff3d6"
                intensity={2.1}
                castShadow={false}
              />

              <PlaybackDriver />

              {/* 3D City Layers */}
              <Suspense fallback={null}>
                <CityGridPlane />
                <CityDistrictPlates />
                <CityBuildings />
                <CityRoadNetwork />
                <CityIncidentMarkers
                  incidents={incidents}
                  decisions={decisions}
                  selectedIncidentId={selectedIncidentId}
                  onSelectIncident={onSelectIncident}
                />
                <CityResourceMarkers
                  resources={resources}
                  incidents={incidents}
                  decisions={decisions}
                  selectedIncidentId={selectedIncidentId}
                />
                <CameraController
                  incidents={incidents}
                  selectedIncidentId={selectedIncidentId}
                />
              </Suspense>
            </Canvas>
          )}
        </WebGLGuard>

        {/* Tactical HUD Overlay in 3D Scene */}
        <div className="absolute top-2.5 right-2.5 z-10 flex items-center gap-2">
          <PlaybackControls />
          <button
            onClick={handleResetCamera}
            className="hud-panel px-2.5 py-1 rounded-md text-[10px] font-mono font-semibold text-cyan-300 hover:text-slate-900 border border-cyan-500/30 flex items-center gap-1.5 transition-all shadow-md"
            title="Reset camera to overview"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset Camera</span>
          </button>
        </div>
      </div>
    </City3DErrorBoundary>
  );
};
