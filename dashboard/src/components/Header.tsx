import type React from 'react';
import { useEffect, useState } from 'react';
import { Activity, Clock3, ChevronDown, Settings2, Pause, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import type { StatePayload } from '../types/api';
import type { DashboardMode } from '../types/dashboard';
import { NAV_ITEMS, type DashboardTab } from './navigation';
import { ExperienceModeSwitch } from './ExperienceModeSwitch';

interface HeaderProps {
  state: StatePayload | null;
  isConnected: boolean;
  isRefreshing: boolean;
  activeTab: DashboardTab;
  onRefresh: () => void;
  onTogglePlayPause: () => void;
  lastUpdatedAt?: number | null;
  onNavigate: (tab: DashboardTab) => void;
  children: React.ReactNode;
  mode: DashboardMode;
  onModeChange: (mode: DashboardMode) => void;
}

export const Header: React.FC<HeaderProps> = ({ state, isConnected, isRefreshing, activeTab, onRefresh, onTogglePlayPause, lastUpdatedAt, onNavigate, children, mode, onModeChange }) => {
  const [toolsOpen, setToolsOpen] = useState(false);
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
    <header className="operations-header">
      <button type="button" className="workspace-brand" popoverTarget="workspace-menu" aria-label="Open navigation">
        <Activity size={26} /><strong>JevCity</strong><ChevronDown size={16} />
      </button>
      <nav popover="auto" id="workspace-menu" aria-label="Main navigation">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" aria-current={activeTab === id ? 'page' : undefined}
            onClick={event => {
              event.currentTarget.closest('nav')?.hidePopover();
              if (id === 'flow') onModeChange('presenter');
              else onNavigate(id);
            }}>
            <Icon size={17} />{id === 'flow' ? 'Presenter' : label}
          </button>
        ))}
      </nav>
      <h1 className="sr-only">{NAV_ITEMS.find(item => item.id === activeTab)?.label}</h1>
      {children}
      {activeTab === 'command' && <div className="session-indicator">
        <span data-connected={isConnected}>{!isConnected ? 'Offline' : !state ? 'Connecting' : liveFeeds ? 'Live feeds' : 'Simulation'}</span>
        <time title={simTime}>{state?.simulated_time ? simTime.slice(11) : ''}</time>
      </div>}
      <button type="button" className="ops-tools-button" aria-label="Dashboard settings" aria-expanded={toolsOpen} aria-controls="ops-tools" onClick={() => setToolsOpen(!toolsOpen)}><Settings2 size={19} /></button>
      <div id="ops-tools" className={toolsOpen ? 'header-actions tools-open' : 'header-actions'}>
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
