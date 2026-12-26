import type React from 'react';
import { useEffect, useState } from 'react';
import { Brain, ChevronDown, Clock3, Menu, Play, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useCan } from '../hooks/useAccess';
import { clockMoves } from '../lib/clock';
import { adviserStatusWord } from '../lib/engine';
import { denyReason } from '../lib/roles';
import type { StatePayload } from '../types/api';
import { PAGES, type DashboardTab } from '../lib/views';

interface HeaderProps {
  state: StatePayload | null;
  isConnected: boolean;
  isRefreshing: boolean;
  activeTab: DashboardTab;
  onRefresh: () => void;
  onTogglePlayPause: () => void;
  lastUpdatedAt?: number | null;
  onMenuClick: () => void;
  /** Search, help, notifications and the account. */
  tools?: React.ReactNode;
}

export const Header: React.FC<HeaderProps> = ({ state, isConnected, isRefreshing, activeTab, onRefresh, onTogglePlayPause, lastUpdatedAt, onMenuClick, tools }) => {
  const [now, setNow] = useState(() => Date.now());
  const maySimulate = useCan('simulate');
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const live = state?.feed_mode === 'live';
  const moves = clockMoves(state);
  const status = state?.last_laya_status ?? null;
  const engineTone = !status ? 'text-slate-400' : status === 'ok' ? 'text-emerald-300' : status === 'timeout' || status === 'invalid_response' ? 'text-amber-300' : 'text-rose-300';
  const clock = state?.simulated_time
    ? new Date(new Date(state.simulated_time).getTime() + (live ? 5 * 3600_000 : 0)).toISOString()
    : null;
  const simDate = clock?.slice(0, 10);
  const simTime = clock ? `${clock.slice(11, 19)} ${live ? 'PKT' : 'UTC'}` : 'Awaiting data';
  const age = lastUpdatedAt == null ? null : Math.max(0, Math.round((now - lastUpdatedAt) / 1000));

  return (
    <header className="app-header">
      <button className="header-menu" type="button" aria-label="Open navigation" onClick={onMenuClick}><Menu size={20} /></button>
      <div className="header-page">
        <h1>{PAGES[activeTab].name}</h1>
        <p>{PAGES[activeTab].question}</p>
      </div>
      <div className="header-actions">
        <div className={`header-pill ${isConnected ? 'is-good' : 'is-bad'}`} title={isConnected ? 'Backend connected' : 'Backend unreachable'}>
          {isConnected ? <Wifi size={15} /> : <WifiOff size={15} />}<span>{isConnected ? 'Connected' : 'Offline'}</span>
        </div>
        {state && <details className={`header-runtime-details ${engineTone}`}>
          <summary title="Show AI service details"><Brain size={15} /><span>AI services</span><ChevronDown size={13} /></summary>
          <div className="header-runtime-popover"><div><span>AI adviser · Laya</span><strong>{state.laya_mode} · {adviserStatusWord(status)}</strong></div>{state.vision_mode && <div><span>Visual analysis engine · Vision</span><strong>{state.vision_mode}</strong></div>}</div>
        </details>}
        <div className="header-clock" title={`Simulation clock${simDate ? `, ${simDate}` : ''}, and external feed mode`}><Clock3 size={15} /><span>{simDate && <span className="clock-date">{simDate} </span>}{simTime}</span><span className={`mode-tag feed-mode-tag ${live ? 'live' : ''}`} data-testid="feed-mode-label">{live ? 'LIVE FEEDS' : 'MOCK FEEDS'}</span></div>
        {!live && state && <button className={`run-toggle ${moves ? 'running' : ''}`} type="button" onClick={onTogglePlayPause} disabled={!maySimulate} title={maySimulate ? (moves ? 'Pause the simulation' : 'Start the clock and simulated travel. Travel then stays on until a reset.') : denyReason([], 'simulate')}>{moves ? <><span className="status-dot" />RUNNING</> : <><Play size={13} />{maySimulate ? 'PAUSED · START' : 'PAUSED'}</>}{!maySimulate && <span className="sh-sr"> {denyReason([], 'simulate')}</span>}</button>}
        {age != null && <span className="header-freshness">Updated {age}s ago</span>}
        <button className="icon-button refresh-button" type="button" onClick={onRefresh} disabled={isRefreshing} aria-label="Refresh dashboard" title="Refresh dashboard">{isRefreshing ? <RefreshCw className="spin" size={17} /> : <RefreshCw size={17} />}</button>
        {tools}
      </div>
    </header>
  );
};
