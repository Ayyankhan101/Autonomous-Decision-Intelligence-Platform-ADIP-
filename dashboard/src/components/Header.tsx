import type React from 'react';
import { useEffect, useState } from 'react';
import { Activity, Brain, Clock3, Menu, Pause, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import type { StatePayload } from '../types/api';
import type { DashboardTab } from './AppSidebar';

interface HeaderProps {
  state: StatePayload | null;
  isConnected: boolean;
  isRefreshing: boolean;
  activeTab: DashboardTab;
  onRefresh: () => void;
  onTogglePlayPause: () => void;
  lastUpdatedAt?: number | null;
  onMenuClick: () => void;
}

const PAGE: Record<DashboardTab, { title: string; description: string }> = {
  flow: { title: 'Decision Flow', description: 'Follow the evidence behind one live incident.' },
  command: { title: 'Operations', description: 'Manage incidents, response controls, and system configuration.' },
  cityops: { title: 'City Operations', description: 'Explore the operational city view and manage active response activity.' },
  whatif: { title: 'What-If Simulator', description: 'Test response scenarios against the current operational state.' },
  audit: { title: 'Audit & Verification', description: 'Review decision history and verify the append-only audit record.' },
  governance: { title: 'AI Governance & Assurance', description: 'Inspect decision evidence, oversight signals and audit integrity.' },
};

export const Header: React.FC<HeaderProps> = ({ state, isConnected, isRefreshing, activeTab, onRefresh, onTogglePlayPause, lastUpdatedAt, onMenuClick }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const live = state?.feed_mode === 'live';
  const status = state?.last_laya_status ?? 'ok';
  const engineTone = status === 'ok' ? 'text-emerald-300' : status === 'timeout' || status === 'invalid_response' ? 'text-amber-300' : 'text-rose-300';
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
        <div className={`header-pill ${isConnected ? 'is-good' : 'is-bad'}`} title={isConnected ? 'Backend connected' : 'Backend unreachable'}>
          {isConnected ? <Wifi size={15} /> : <WifiOff size={15} />}<span>{isConnected ? 'Connected' : 'Offline'}</span>
        </div>
        {state && <div className={`header-pill runtime-pill ${engineTone}`} title={`LAYA runtime: ${state.laya_mode} / ${status}`}><Brain size={15} /><span>AI engine · {state.laya_mode}</span><span className="runtime-detail">{status}</span></div>}
        {state?.vision_mode && <div className="header-pill runtime-pill vision-pill" title={`Vision runtime: ${state.vision_mode}`}><Activity size={15} /><span>Vision · {state.vision_mode}</span></div>}
        <div className="header-clock"><Clock3 size={15} /><span>{simTime}</span><span className={`mode-tag ${live ? 'live' : ''}`}>{live ? 'LIVE' : 'SIM'}</span></div>
        {!live && state && <button className={`run-toggle ${state.running ? 'running' : ''}`} type="button" onClick={onTogglePlayPause} title={state.running ? 'Pause simulation' : 'Resume simulation'}>{state.running ? <><span className="status-dot" />RUNNING</> : <><Pause size={13} />PAUSED</>}</button>}
        {age != null && <span className="header-freshness">Updated {age}s ago</span>}
        <button className="icon-button refresh-button" type="button" onClick={onRefresh} disabled={isRefreshing} aria-label="Refresh dashboard" title="Refresh dashboard">{isRefreshing ? <RefreshCw className="spin" size={17} /> : <RefreshCw size={17} />}</button>
      </div>
    </header>
  );
};
