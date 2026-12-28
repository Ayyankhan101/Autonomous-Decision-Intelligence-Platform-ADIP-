import type React from 'react';
import { useState } from 'react';
import {
  Brain,
  Camera,
  ChevronDown,
  ChevronUp,
  Flame,
  Play,
  Pause,
  RotateCcw,
  ShieldAlert,
  Sliders,
  Users,
  RefreshCw,
} from 'lucide-react';
import { LAYA_PLACE, adviserStatusWord } from '../lib/engine';
import { api } from '../services/api';
import { useActionToast } from '../hooks/useActionToast';
import { ToastBanner } from './ToastBanner';
import type { InjectionMode, StatePayload } from '../types/api';

interface SimulationControlsProps {
  running: boolean;
  /** Starts the clock again, with simulated travel. */
  onResume: () => Promise<void>;
  sessionSeed: number;
  scenarioSeed: number;
  incidentCount: number;
  decisionCount: number;
  onReset?:()=>void;
  onRefresh: () => void;
  layaMode?: string;
  layaLiveOn?: StatePayload['laya_live_on'];
  visionMode?: string;
  layaStatus?: string | null;
  visionStatus?: string | null;
  isLive?: boolean;
  isConnected?: boolean;
  isRefreshing?: boolean;
}

const MODE_WORD: Record<string, string> = { mock: 'Demonstration', cache: 'Saved answers', live: 'Live model' };

export const SimulationControls: React.FC<SimulationControlsProps> = ({
  running,
  onResume,
  sessionSeed,
  scenarioSeed,
  incidentCount,
  decisionCount,
  onReset,
  onRefresh,
  layaMode = 'mock',
  layaLiveOn = 'this computer',
  visionMode = 'mock',
  layaStatus,
  visionStatus,
  isLive = false,
  isConnected = true,
  isRefreshing = false,
}) => {
  const [sSeed, setSSeed] = useState(sessionSeed);
  const [rSeed, setRSeed] = useState(scenarioSeed);
  const [harnessOpen, setHarnessOpen] = useState(false);

  // Bad data injection state
  const [badDataMode, setBadDataMode] = useState<InjectionMode>('adversarial_notes');

  // Laya runtime mode toggle (demo-liveness)
  // Derived during render: sync with server state when props change
  const [modeTargetOverride, setModeTarget] = useState<'mock' | 'cache' | 'live' | null>(null);
  const [visionTargetOverride, setVisionTarget] = useState<'mock' | 'cache' | 'live' | null>(null);
  const modeTarget = modeTargetOverride ?? (layaMode as 'mock' | 'cache' | 'live');
  const visionTarget = visionTargetOverride ?? (visionMode as 'mock' | 'cache' | 'live');

  // Reset override when server state matches (e.g. after Hud quick-mode button)
  if (modeTargetOverride !== null && modeTargetOverride === layaMode) {
    setModeTarget(null);
  }
  if (visionTargetOverride !== null && visionTargetOverride === visionMode) {
    setVisionTarget(null);
  }

  const layaWord: Record<string, string> = { mock: 'Simulated answers', cache: 'Saved simulated answers', live: `Real Laya model ${LAYA_PLACE[layaLiveOn]}` };

  const { message, busy: isSubmitting, dismiss, run } = useActionToast(4000);

  const hasSessionData = incidentCount > 0 || decisionCount > 0;

  // Each handler: call the API, refresh the dashboard, return the toast text.
  const handleTogglePlayPause = () =>
    run(async () => {
      let text: string;
      if (running) {
        await api.pauseSimulation();
        text = 'Simulation paused';
      } else if (hasSessionData) {
        await onResume();
        text = 'Simulation resumed';
      } else {
        await api.startSimulation({ session_seed: sSeed, scenario_seed: rSeed });
        // A new session starts with travel off, and its clock would stand still.
        if (!isLive) await api.setExecutionSpeed(4);
        text = 'Simulation started';
      }
      onRefresh();
      return text;
    });

  const handleReset = () => {
    if (!window.confirm('Reset the simulation and clear its current scenario state?')) return;
    run(async () => {
      await api.resetSimulation(sSeed, rSeed);
      onReset?.();
      onRefresh();
      return `Simulation reset. Session seed ${sSeed}, scenario seed ${rSeed}.`;
    });
  };

  const handleInjectBadData = () => {
    if (!window.confirm(`Run the ${badDataMode.replaceAll('_', ' ')} fault-injection test?`)) return;
    return run(async () => {
      const res = await api.injectBadData({ mode: badDataMode });
      onRefresh();
      return `Unsafe test report sent: ${res.incident_id || 'OK'}`;
    });
  };

  const handleSecondEmergency = () => {
    if (!window.confirm('Trigger a second emergency in North Sector for the resource contention test?')) return;
    return run(async () => {
      const res = await api.injectSecondEmergency({ incident_type: 'fire', zone: 'north' });
      onRefresh();
      return `Second emergency reported: ${res.incident_id || 'OK'}`;
    });
  };

  const handleSybilFlood = () => {
    if (!window.confirm('Run the Sybil flood test? This submits five simulated reports using fake identities.')) return;
    return run(async () => {
      const res = await api.injectSybil({ reports: 5 });
      onRefresh();
      return `${res.fake_sources.length} fake reports sent for ${res.incident_id}`;
    });
  };

  const handleLayaMode = () =>
    run(async () => {
      const res = await api.setLayaMode(modeTarget);
      onRefresh();
      return `AI recommendations: ${layaWord[res.mode] ?? res.mode}`;
    });

  const handleVisionMode = () =>
    run(async () => {
      const res = await api.setVisionMode(visionTarget);
      onRefresh();
      return `Image analysis: ${MODE_WORD[res.mode] ?? res.mode}`;
    });

  return (
      <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4 shadow-md flex flex-col gap-4 simulation-panel">
      <ToastBanner message={message} onDismiss={dismiss} />

      <div className="control-sections-grid">
      {/* Simulation Controls */}
      <section className="control-section">
        <div className="flex items-center justify-between mb-2.5">
          <h3 className="text-sm font-semibold text-slate-100">Quick Actions</h3>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleTogglePlayPause}
            disabled={isSubmitting}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all shadow-sm ${
              running
                ? 'bg-amber-700 hover:bg-amber-800 text-white'
                : 'bg-emerald-700 hover:bg-emerald-800 text-white'
            }`}
          >
            {running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>
              {running ? 'Pause Simulation' : hasSessionData ? 'Resume Simulation' : 'Start Simulation'}
            </span>
          </button>

          <button
            onClick={handleReset}
            disabled={isSubmitting}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5 transition-all"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Simulation</span>
          </button>
          <button
            onClick={onRefresh}
            disabled={isRefreshing || isSubmitting}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5 transition-all disabled:opacity-50 disabled:cursor-wait"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'spin' : ''}`} />
            <span>Refresh Data</span>
          </button>
        </div>

        <div className="flex items-center gap-3 mt-2 text-xs font-mono">
          <span className="text-slate-400">
            Incidents: <strong className="text-amber-300">{incidentCount}</strong>
          </span>
          <span className="text-slate-600">•</span>
          <span className="text-slate-400">
            Decisions: <strong className="text-blue-300">{decisionCount}</strong>
          </span>
        </div>
      </section>

      <section className="engine-config-section">
      <h3 className="text-sm font-semibold text-slate-100">AI models</h3>
      <div className="engine-config-grid">
      {/* LAYA runtime adapter selection */}
      <div className="engine-config-card">
        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 mb-2 flex items-center gap-1.5">
          <Brain className="w-3.5 h-3.5 text-teal-400" />
          <span>AI recommendations (Laya)</span>
        </h4>
        <div className="engine-status-line"><span>Current mode</span><strong>{layaWord[layaMode] ?? layaMode}</strong><span className={`engine-status ${!isConnected ? '' : layaMode === 'mock' || (layaMode === 'cache' && layaStatus === 'ok') ? 'mock' : layaStatus === 'ok' ? 'good' : layaStatus === 'error' || layaStatus === 'unavailable' ? 'bad' : layaStatus ? 'warn' : ''}`}>{!isConnected ? 'Not confirmed, backend offline' : layaMode === 'mock' ? 'Fixed test answers' : layaMode === 'cache' && layaStatus === 'ok' ? 'Saved test answers' : layaStatus === 'ok' ? 'Active' : adviserStatusWord(layaStatus)}</span></div>
        <div className="flex gap-2">
          <select
            value={modeTarget}
            onChange={(e) => setModeTarget(e.target.value as 'mock' | 'cache' | 'live')}
            aria-label="Who gives the AI recommendations"
            className="flex-1 bg-slate-950 border border-slate-800 rounded px-2 py-1.5 text-xs text-slate-200 focus:border-teal-500 focus:outline-none"
          >
            {Object.entries(layaWord).map(([mode, label]) => <option key={mode} value={mode}>{label}</option>)}
          </select>
          <button
            onClick={handleLayaMode}
            disabled={isSubmitting || modeTarget === layaMode}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-teal-950 hover:bg-teal-900 text-teal-200 border border-teal-800/50 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
          >
            {isSubmitting && modeTarget === 'live' && layaMode !== 'live' ? 'Starting…' : 'Apply mode'}
          </button>
        </div>
      </div>

      {/* Vision runtime adapter selection */}
      <div className="engine-config-card">
        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 mb-2 flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5 text-teal-400" />
          <span>Image analysis</span>
        </h4>
        <div className="engine-status-line"><span>Current mode</span><strong>{MODE_WORD[visionMode] ?? visionMode}</strong><span className={`engine-status ${!isConnected ? '' : visionMode === 'mock' ? 'mock' : visionStatus === 'ok' ? 'good' : visionStatus === 'unavailable' || visionStatus === 'invalid_response' ? 'bad' : ''}`}>{!isConnected ? 'Not confirmed, backend offline' : visionMode === 'mock' ? 'Fixed test answers' : visionStatus === 'ok' ? 'Active' : adviserStatusWord(visionStatus)}</span></div>
        <div className="flex gap-2">
          <select
            value={visionTarget}
            onChange={(e) => setVisionTarget(e.target.value as 'mock' | 'cache' | 'live')}
            className="flex-1 bg-slate-950 border border-slate-800 rounded px-2 py-1.5 text-xs text-slate-200 focus:border-teal-500 focus:outline-none"
          >
            <option value="mock">Demonstration</option>
            <option value="cache">Saved answers</option>
            <option value="live">Live model</option>
          </select>
          <button
            onClick={handleVisionMode}
            disabled={isSubmitting || visionTarget === visionMode}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-teal-950 hover:bg-teal-900 text-teal-200 border border-teal-800/50 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
          >
            Apply mode
          </button>
        </div>
      </div>
      </div>
      </section>
      </div>

      {/* Test Harness — collapsed by default, dev/test controls live here */}
      <div className="border-t border-slate-800/80 pt-3">
        <button
          onClick={() => setHarnessOpen((o) => !o)}
          aria-expanded={harnessOpen}
          className="w-full min-h-9 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-400 hover:text-slate-200 transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-slate-500" />
            Advanced simulation tests
          </span>
          {harnessOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>

        {harnessOpen && (
          <div className="mt-3 space-y-3 animate-fade-in">
            {!isLive && (
              <div className="flex items-center gap-1.5 bg-slate-950 px-2.5 py-1 rounded-lg border border-slate-800 text-xs font-mono w-fit">
                <span className="text-slate-400">Session seed</span>
                <input
                  type="number"
                  value={sSeed}
                  onChange={(e) => setSSeed(Number(e.target.value))}
                  className="w-12 bg-transparent text-bright focus:outline-none"
                  title="Session Seed"
                />
                <span className="text-slate-600">/</span>
                <span className="text-slate-400">Scenario seed</span>
                <input
                  type="number"
                  value={rSeed}
                  onChange={(e) => setRSeed(Number(e.target.value))}
                  className="w-12 bg-transparent text-bright focus:outline-none"
                  title="Scenario Seed"
                />
              </div>
            )}
            {isLive && (
              <div className="bg-cyan-950/40 border border-cyan-500/30 rounded-lg px-2.5 py-1.5 text-xs font-mono text-cyan-200">
                Live mode — seeds disabled; clock is wall-clock (PKT).
              </div>
            )}

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
                <span>Test the safety checks</span>
              </h4>

              <div className="flex gap-2 mb-2">
                <select
                  value={badDataMode}
                  onChange={(e) => setBadDataMode(e.target.value as InjectionMode)}
                  className="flex-1 bg-slate-950 border border-slate-800 rounded px-2 py-1.5 text-xs text-slate-200 focus:border-rose-500 focus:outline-none"
                >
                  <option value="adversarial_notes">Notes that try to instruct the AI</option>
                  <option value="conflicting_reports">Conflicting Reports</option>
                  <option value="missing_fields">Missing Critical Fields</option>
                  <option value="out_of_range">Out-of-Range Coordinates</option>
                </select>

                <button
                  onClick={handleInjectBadData}
                  disabled={isSubmitting}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-950 hover:bg-rose-900 text-rose-300 border border-rose-800/50 shadow-sm transition-all"
                >
                  Test Invalid Data
                </button>
              </div>

              <button
                onClick={handleSecondEmergency}
                disabled={isSubmitting}
                className="w-full py-1.5 rounded-lg text-xs font-semibold bg-amber-950/70 hover:bg-amber-900/70 text-amber-300 border border-amber-800/50 flex items-center justify-center gap-1.5 shadow-sm transition-all mt-1"
                title="Reports a second major emergency in the North zone, so that two cases need the same units"
              >
                <Flame className="w-3.5 h-3.5 text-amber-400" />
                <span>Test a Second Emergency</span>
              </button>

              <button
                onClick={handleSybilFlood}
                disabled={isSubmitting}
                className="w-full py-1.5 rounded-lg text-xs font-semibold bg-fuchsia-950/70 hover:bg-fuchsia-900/70 text-fuchsia-300 border border-fuchsia-800/50 flex items-center justify-center gap-1.5 shadow-sm transition-all mt-1"
                title="Sends five reports from invented people for one incident, to test the trust score"
              >
                <Users className="w-3.5 h-3.5 text-fuchsia-400" />
                <span>Test 5 Fake Reports</span>
              </button>

              {/* Honest labeling — persistent note (workstream B3) */}
              <div className="mt-2 bg-slate-950/80 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-500 leading-relaxed">
                Incidents come from people’s reports. Outside feeds only add context. Traffic is simulated
                and changes with the weather. There is no link to Rescue 1122: it has no public API.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
