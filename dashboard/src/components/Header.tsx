import type React from 'react';
import { useEffect, useState } from 'react';
import { Clock3, Menu, Pause, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import type { StatePayload } from '../types/api';
import type { DashboardMode } from '../types/dashboard';
import type { DashboardTab } from './AppSidebar';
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
  flow: { title: 'Decision Flow', description: 'Follow the evidence behind one live incident.' },
  command: { title: 'Operations', description: 'Manage incidents, response controls, and system configuration.' },
  cityops: { title: 'City Operations', description: 'Explore the operational city view and manage active response activity.' },
  whatif: { title: 'What-If Simulator', description: 'Test response scenarios against the current operational state.' },
  audit: { title: 'Audit & Verification', description: 'Review decision history and verify the append-only audit record.' },
  governance: { title: 'AI Governance & Assurance', description: 'Inspect decision evidence, oversight signals and audit integrity.' },
};

export const Header: React.FC<HeaderProps> = ({ state, isConnected, isRefreshing, activeTab, onRefresh, onTogglePlayPause, lastUpdatedAt, onMenuClick, mode, onModeChange }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const liveFeeds = state?.feed_mode === 'live';
  const simTime = state?.simulated_time
    ? `${new Date(state.simulated_time).toISOString().replace('T', ' ').slice(0, 19)} UTC`
    : 'Awaiting data';
  const age = lastUpdatedAt == null ? null : Math.max(0, Math.round((now - lastUpdatedAt) / 1000));

  return (
    <header className="app-header">
      <button className="header-menu" type="button" aria-label="Open navigation" onClick={onMenuClick}><Menu size={20} /></button>
      <div className="header-page">
          <div className="header-eyebrow">JevCity / Operations workspace</div>
        <h1>{PAGE[activeTab].title}</h1>
        <p>{PAGE[activeTab].description}</p>
      </div>
      <div className="header-actions">
        <ExperienceModeSwitch mode={mode} onChange={onModeChange} />
        <div className={`header-pill ${isConnected ? 'is-good' : 'is-bad'}`} title={isConnected ? 'Backend connected' : 'Backend unreachable'}>
          {isConnected ? <Wifi size={15} /> : <WifiOff size={15} />}<span>{isConnected ? 'Connected' : 'Offline'}</span>
        </div>
        <div className="header-clock" title="Simulation clock and external feed mode"><Clock3 size={15} /><span className="header-clock-label">SIM · {simTime}</span>{state && <span className={`mode-tag feed-mode-tag ${liveFeeds ? 'live' : ''}`} data-testid="feed-mode-label">{liveFeeds ? 'LIVE FEEDS' : 'MOCK FEEDS'}</span>}</div>
        {!liveFeeds && state && <button className={`run-toggle ${state.running ? 'running' : ''}`} type="button" onClick={onTogglePlayPause} title={state.running ? 'Pause simulation' : 'Resume simulation'}>{state.running ? <><span className="status-dot" />RUNNING</> : <><Pause size={13} />PAUSED</>}</button>}
        {age != null && <span className="header-freshness">Updated {age}s ago</span>}
        <button className="icon-button refresh-button" type="button" onClick={onRefresh} disabled={isRefreshing} aria-label="Refresh dashboard" title="Refresh dashboard">{isRefreshing ? <RefreshCw className="spin" size={17} /> : <RefreshCw size={17} />}</button>
      </div>
    </header>
  );
};
