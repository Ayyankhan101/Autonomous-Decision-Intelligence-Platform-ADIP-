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
  Send,
  ShieldAlert,
  Sliders,
  Users,
  Zap,
  X,
  RefreshCw,
} from 'lucide-react';
import { api } from '../services/api';
import { useActionToast } from '../hooks/useActionToast';
import { ToastBanner } from './ToastBanner';
import type {
  IncidentType,
  InjectionMode,
  Zone,
} from '../types/api';

interface SimulationControlsProps {
  running: boolean;
  sessionSeed: number;
  scenarioSeed: number;
  incidentCount: number;
  decisionCount: number;
  point?: import('./PeshawarMap').MapPoint|null;
  onClearPoint?:()=>void;
  onCreated?:(id:string)=>void;
  onReset?:()=>void;
  onRefresh: () => void;
  layaMode?: string;
  visionMode?: string;
  layaStatus?: string | null;
  visionStatus?: string | null;
  isLive?: boolean;
  isRefreshing?: boolean;
}

export const SimulationControls: React.FC<SimulationControlsProps> = ({
  running,
  sessionSeed,
  scenarioSeed,
  incidentCount,
  decisionCount,
  point,onClearPoint,onCreated,onReset,
  onRefresh,
  layaMode = 'mock',
  visionMode = 'mock',
  layaStatus,
  visionStatus,
  isLive = false,
  isRefreshing = false,
}) => {
  const [sSeed, setSSeed] = useState(sessionSeed);
  const [rSeed, setRSeed] = useState(scenarioSeed);
  const [harnessOpen, setHarnessOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  // Inject incident form state
  const [incType, setIncType] = useState<IncidentType>('accident');
  const [incZone, setIncZone] = useState<Zone>('east');
  const [incSeverity, setIncSeverity] = useState('moderate');
  const [incNotes, setIncNotes] = useState('');
  const [multiReport, setMultiReport] = useState(false);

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
        await api.resumeSimulation();
        text = 'Simulation resumed';
      } else {
        await api.startSimulation({ session_seed: sSeed, scenario_seed: rSeed });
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
      return `Simulation reset with seeds S:${sSeed} / R:${rSeed}`;
    });
  };

  const handleInjectIncident = (e: React.FormEvent) => {
    e.preventDefault();
    return run(async () => {
      const res = await api.injectIncident({
        incident_type: incType,
        zone: point?.zone ?? incZone,
        ...(point && {lat:point.lat,lon:point.lon}),
        severity: incSeverity,
        notes: incNotes || undefined,
        multi_report: multiReport,
      });
      setIncNotes('');
      setReportOpen(false);
      if(res.incident_id) onCreated?.(res.incident_id);
      onRefresh();
      return `Incident injected: ${res.incident_id || 'OK'}`;
    });
  };

  const handleInjectBadData = () => {
    if (!window.confirm(`Run the ${badDataMode.replaceAll('_', ' ')} fault-injection test?`)) return;
    return run(async () => {
      const res = await api.injectBadData({ mode: badDataMode });
      onRefresh();
      return `Bad data injected (${badDataMode}): ${res.incident_id || 'OK'}`;
    });
  };

  const handleSecondEmergency = () => {
    if (!window.confirm('Trigger a second emergency in North Sector for the resource contention test?')) return;
    return run(async () => {
      const res = await api.injectSecondEmergency({ incident_type: 'fire', zone: 'north' });
      onRefresh();
      return `Second Emergency triggered: ${res.incident_id || 'OK'}`;
    });
  };

  const handleSybilFlood = () => {
    if (!window.confirm('Run the Sybil flood test? This submits five simulated reports using fake identities.')) return;
    return run(async () => {
      const res = await api.injectSybil({ reports: 5 });
      onRefresh();
      return `Sybil flood: ${res.fake_sources.length} fake sources on ${res.incident_id}`;
    });
  };

  const handleLayaMode = () =>
    run(async () => {
      const res = await api.setLayaMode(modeTarget);
      onRefresh();
      return `Laya adapter: ${res.previous_mode} → ${res.mode}`;
    });

  const handleVisionMode = () =>
    run(async () => {
      const res = await api.setVisionMode(visionTarget);
      onRefresh();
      return `Vision analyzer: ${res.previous_mode} → ${res.mode}`;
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
                ? 'bg-amber-600 hover:bg-amber-500 text-white'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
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

        <div className="flex items-center gap-3 mt-2 text-[11px] font-mono">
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
      <h3 className="text-sm font-semibold text-slate-100">AI Engine Configuration</h3>
      <div className="engine-config-grid">
      {/* LAYA runtime adapter selection */}
      <div className="engine-config-card">
        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 mb-2 flex items-center gap-1.5">
          <Brain className="w-3.5 h-3.5 text-teal-400" />
          <span>LayA Advice Model</span>
        </h4>
        <div className="engine-status-line"><span>Current mode</span><strong>{layaMode}</strong><span className={`engine-status ${layaMode === 'mock' ? 'mock' : layaStatus === 'ok' ? 'good' : layaStatus === 'error' || layaStatus === 'unavailable' ? 'bad' : layaStatus ? 'warn' : ''}`}>{layaMode === 'mock' ? 'Mock' : layaStatus === 'ok' ? 'Active' : layaStatus ?? 'Status unavailable'}</span></div>
        <div className="flex gap-2">
          <select
            value={modeTarget}
            onChange={(e) => setModeTarget(e.target.value as 'mock' | 'cache' | 'live')}
            className="flex-1 bg-slate-950 border border-slate-800 rounded px-2 py-1.5 text-xs text-slate-200 focus:border-teal-500 focus:outline-none"
          >
            <option value="mock">Demo (mock)</option>
            <option value="cache">Cached responses</option>
            <option value="live">Live model</option>
          </select>
          <button
            onClick={handleLayaMode}
            disabled={isSubmitting || modeTarget === layaMode}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-teal-950 hover:bg-teal-900 text-teal-200 border border-teal-800/50 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
          >
            Apply mode
          </button>
        </div>
      </div>

      {/* Vision runtime adapter selection */}
      <div className="engine-config-card">
        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 mb-2 flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5 text-teal-400" />
          <span>Vision Analysis Engine</span>
        </h4>
        <div className="engine-status-line"><span>Current mode</span><strong>{visionMode}</strong><span className={`engine-status ${visionMode === 'mock' ? 'mock' : visionStatus === 'ok' ? 'good' : visionStatus === 'unavailable' || visionStatus === 'invalid_response' ? 'bad' : ''}`}>{visionMode === 'mock' ? 'Mock' : visionStatus === 'ok' ? 'Active' : visionStatus ?? 'No result recorded'}</span></div>
        <div className="flex gap-2">
          <select
            value={visionTarget}
            onChange={(e) => setVisionTarget(e.target.value as 'mock' | 'cache' | 'live')}
            className="flex-1 bg-slate-950 border border-slate-800 rounded px-2 py-1.5 text-xs text-slate-200 focus:border-teal-500 focus:outline-none"
          >
            <option value="mock">Demo (mock)</option>
            <option value="cache">Cached responses</option>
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

      {point && <p className="twin-inline">Map pin · {point.zone} · {point.lat.toFixed(5)}, {point.lon.toFixed(5)} <button onClick={onClearPoint}>Clear pin</button></p>}
      <button type="button" className="report-incident-trigger"  onClick={() => setReportOpen(true)}>
        <Zap className="w-4 h-4" />
        <span>{isLive ? 'Report Incident' : 'Report Test Incident'}</span>
      </button>

      {reportOpen && <div className="report-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setReportOpen(false); }} onKeyDown={(event) => { if (event.key === 'Escape') setReportOpen(false); }}>
        <section className="report-modal" role="dialog" aria-modal="true" aria-labelledby="report-incident-title">
      <form onSubmit={handleInjectIncident}>
        <div className="report-modal-heading">
          <div><span className="section-kicker">INCIDENT INTAKE</span><h2 id="report-incident-title">{isLive ? 'Manual Incident Report' : 'Report Test Incident'}</h2></div>
          <button className="icon-button" type="button" onClick={() => setReportOpen(false)} aria-label="Close incident report"><X size={18} /></button>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs mb-2">
          <div>
            <label className="text-[10px] text-slate-400 block mb-1">Type</label>
            <select
              value={incType}
              onChange={(e) => setIncType(e.target.value as IncidentType)}
              className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1.5 text-slate-200 focus:border-blue-500 focus:outline-none capitalize"
            >
              <option value="accident">Accident</option>
              <option value="fire">Fire</option>
              <option value="flood">Flood</option>
              <option value="traffic_spike">Traffic Spike</option>
            </select>
          </div>

          <div>
            <label className="text-[10px] text-slate-400 block mb-1">Zone</label>
            <select
              value={point?.zone ?? incZone} disabled={!!point}
              onChange={(e) => setIncZone(e.target.value as Zone)}
              className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1.5 text-slate-200 focus:border-blue-500 focus:outline-none capitalize"
            >
              <option value="north">North Sector</option>
              <option value="central">Central Core</option>
              <option value="east">East Corridor</option>
              <option value="south">South District</option>
              <option value="west">West Sector</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs mb-2">
          <div>
            <label className="text-[10px] text-slate-400 block mb-1">Reported Severity</label>
            <select
              value={incSeverity}
              onChange={(e) => setIncSeverity(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1.5 text-slate-200 focus:border-blue-500 focus:outline-none capitalize"
            >
              <option value="minor">Minor</option>
              <option value="moderate">Moderate</option>
              <option value="severe">Severe</option>
            </select>
          </div>

          <div className="flex items-center gap-2 pt-4">
            <input
              type="checkbox"
              id="multiReport"
              checked={multiReport}
              onChange={(e) => setMultiReport(e.target.checked)}
              className="rounded bg-slate-950 border-slate-800 text-blue-600 focus:ring-0"
            />
            <label htmlFor="multiReport" className="text-[11px] text-slate-300">
              Include conflicting test report
            </label>
          </div>
        </div>

        <div className="mb-2.5">
          <textarea
            rows={3}
            placeholder="Incident notes (optional free text)..."
            value={incNotes}
            onChange={(e) => setIncNotes(e.target.value)}
            className="w-full bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-xs text-slate-200 focus:border-blue-500 focus:outline-none placeholder:text-slate-600"
          />
        </div>

        <div className="report-modal-actions">
          <button type="button" className="secondary-action" onClick={() => setReportOpen(false)}>Cancel</button>
          <button type="submit" disabled={isSubmitting} className="primary-action">
            <Send className="w-3.5 h-3.5" /><span>{isSubmitting ? 'Submitting…' : 'Submit Report'}</span>
          </button>
        </div>
      </form>
        </section>
      </div>}

      {/* Test Harness — collapsed by default, dev/test controls live here */}
      <div className="border-t border-slate-800/80 pt-3">
        <button
          onClick={() => setHarnessOpen((o) => !o)}
          className="w-full flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-400 hover:text-slate-200 transition-colors"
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
                <span className="text-slate-400">S:</span>
                <input
                  type="number"
                  value={sSeed}
                  onChange={(e) => setSSeed(Number(e.target.value))}
                  className="w-12 bg-transparent text-white focus:outline-none"
                  title="Session Seed"
                />
                <span className="text-slate-600">/</span>
                <span className="text-slate-400">R:</span>
                <input
                  type="number"
                  value={rSeed}
                  onChange={(e) => setRSeed(Number(e.target.value))}
                  className="w-12 bg-transparent text-white focus:outline-none"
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
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
                <span>Test the safety checks</span>
              </h4>

              <div className="flex gap-2 mb-2">
                <select
                  value={badDataMode}
                  onChange={(e) => setBadDataMode(e.target.value as InjectionMode)}
                  className="flex-1 bg-slate-950 border border-slate-800 rounded px-2 py-1.5 text-[11px] text-slate-200 focus:border-rose-500 focus:outline-none"
                >
                  <option value="adversarial_notes">Adversarial Notes (Prompt Injection)</option>
                  <option value="conflicting_reports">Conflicting Reports</option>
                  <option value="missing_fields">Missing Critical Fields</option>
                  <option value="out_of_range">Out-of-Range Coordinates</option>
                </select>

                <button
                  onClick={handleInjectBadData}
                  disabled={isSubmitting}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-rose-950 hover:bg-rose-900 text-rose-300 border border-rose-800/50 shadow-sm transition-all"
                >
                  Test Invalid Data
                </button>
              </div>

              <button
                onClick={handleSecondEmergency}
                disabled={isSubmitting}
                className="w-full py-1.5 rounded-lg text-[11px] font-semibold bg-amber-950/70 hover:bg-amber-900/70 text-amber-300 border border-amber-800/50 flex items-center justify-center gap-1.5 shadow-sm transition-all mt-1"
                title="Fires a major second emergency in North Sector to trigger resource contention"
              >
                <Flame className="w-3.5 h-3.5 text-amber-400" />
                <span>Test a Second Emergency</span>
              </button>

              <button
                onClick={handleSybilFlood}
                disabled={isSubmitting}
                className="w-full py-1.5 rounded-lg text-[11px] font-semibold bg-fuchsia-950/70 hover:bg-fuchsia-900/70 text-fuchsia-300 border border-fuchsia-800/50 flex items-center justify-center gap-1.5 shadow-sm transition-all mt-1"
                title="Floods one incident with 5 fabricated reports from fake identities; trust scoring flags them and down-weights the decision"
              >
                <Users className="w-3.5 h-3.5 text-fuchsia-400" />
                <span>Test 5 Fake Reports</span>
              </button>

              {/* Honest labeling — persistent dim note (workstream B3) */}
              <div className="mt-2 bg-slate-950/80 border border-slate-800 rounded-lg px-2.5 py-1.5 text-[10px] font-mono text-slate-500 leading-relaxed">
                Incident stream = live environmental feeds + manual reports; traffic synthetic
                (weather-modulated); Rescue 1122 CPS integration pending — no public API.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
