import type React from 'react';
import { useEffect, useState } from 'react';
import { Brain, ChevronDown, Clock3, Menu, Pause, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import type { StatePayload } from '../types/api';
import type { DashboardTab } from './AppSidebar';
import type { DashboardMode } from '../types/dashboard';
import { ExperienceModeSwitch } from './ExperienceModeSwitch';

interface HeaderProps {
  state: StatePayload | null;
  isConnected: boolean;
  isRefreshing: boolean;
  activeTab: DashboardTab;
  onRefresh: () => void;
  onTogglePlayPause: () => void;
  lastUpdatedAt?: number | null;
  onMenuClick: () => void;
  mode: DashboardMode;
  onModeChange: (mode: DashboardMode) => void;
}

const PAGE: Record<DashboardTab, { title: string; description: string }> = {
  flow: { title: 'Decision Flow', description: 'Follow the evidence behind one incident.' },
  command: { title: 'Dashboard', description: 'A clear view of incidents, response resources and items needing attention.' },
  operations: { title: 'City Operations', description: 'Monitor the live map, select an incident and review its response.' },
  cityops: { title: '3D City View', description: 'Explore the city digital twin and its live operational activity.' },
  whatif: { title: 'What-if Simulation', description: 'Test a response scenario without changing live operations.' },
  audit: { title: 'Trust & Audit', description: 'Review decision evidence, oversight and audit history.' },
};

export const Header: React.FC<HeaderProps> = ({ state, isConnected, isRefreshing, activeTab, onRefresh, onTogglePlayPause, lastUpdatedAt, onMenuClick, mode, onModeChange }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const live = state?.feed_mode === 'live';
  const status = state?.last_laya_status ?? null;
  const engineTone = !status ? 'text-slate-400' : status === 'ok' ? 'text-emerald-300' : status === 'timeout' || status === 'invalid_response' ? 'text-amber-300' : 'text-rose-300';
  const simTime = state?.simulated_time
    ? live
      ? `${new Date(new Date(state.simulated_time).getTime() + 5 * 3600_000).toISOString().replace('T', ' ').slice(0, 19)} PKT`
      : `${new Date(state.simulated_time).toISOString().replace('T', ' ').slice(0, 19)} UTC`
    : 'Awaiting data';
  const age = lastUpdatedAt == null ? null : Math.max(0, Math.round((now - lastUpdatedAt) / 1000));

  return (
    <header className="app-header">
      <button className="header-menu" type="button" aria-label="Open navigation" onClick={onMenuClick}><Menu size={20} /></button>
      <div className="header-page">
        <div className="header-eyebrow">JevCity / Operations</div>
        <h1>{PAGE[activeTab].title}</h1>
        <p>{PAGE[activeTab].description}</p>
      </div>
      <div className="header-actions">
        <ExperienceModeSwitch mode={mode} onChange={onModeChange} />
        <div className={`header-pill ${isConnected ? 'is-good' : 'is-bad'}`} title={isConnected ? 'Backend connected' : 'Backend unreachable'}>
          {isConnected ? <Wifi size={15} /> : <WifiOff size={15} />}<span>{isConnected ? 'Connected' : 'Offline'}</span>
        </div>
        {state && <details className={`header-runtime-details ${engineTone}`}>
          <summary title="Show AI service details"><Brain size={15} /><span>AI services</span><ChevronDown size={13} /></summary>
          <div className="header-runtime-popover"><div><span>Decision engine · LAYA</span><strong>{state.laya_mode} · {status ?? 'status unavailable'}</strong></div>{state.vision_mode && <div><span>Visual analysis engine · Vision</span><strong>{state.vision_mode}</strong></div>}</div>
        </details>}
        <div className="header-clock" title="Simulation clock and external feed mode"><Clock3 size={15} /><span>{simTime}</span><span className={`mode-tag feed-mode-tag ${live ? 'live' : ''}`} data-testid="feed-mode-label">{live ? 'LIVE FEEDS' : 'MOCK FEEDS'}</span></div>
        {!live && state && <button className={`run-toggle ${state.running ? 'running' : ''}`} type="button" onClick={onTogglePlayPause} title={state.running ? 'Pause simulation' : 'Resume simulation'}>{state.running ? <><span className="status-dot" />RUNNING</> : <><Pause size={13} />PAUSED</>}</button>}
        {age != null && <span className="header-freshness">Updated {age}s ago</span>}
        <button className="icon-button refresh-button" type="button" onClick={onRefresh} disabled={isRefreshing} aria-label="Refresh dashboard" title="Refresh dashboard">{isRefreshing ? <RefreshCw className="spin" size={17} /> : <RefreshCw size={17} />}</button>
      </div>
    </header>
  );
};
