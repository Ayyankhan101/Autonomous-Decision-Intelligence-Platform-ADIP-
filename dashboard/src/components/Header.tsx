import type React from 'react';
import { useEffect, useState } from 'react';
import { Brain, ChevronDown, CircleAlert, CircleCheck, Clock3, Info, Menu, Play, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useCan } from '../hooks/useAccess';
import { clockMoves } from '../lib/clock';
import { capability, worstLevel } from '../lib/engine';
import { denyReason } from '../lib/roles';
import { LayaSwitch } from './LayaSwitch';
import type { StatePayload } from '../types/api';
import { PAGES, type DashboardTab } from '../lib/views';

const LEVEL = {
  ok: { Icon: CircleCheck, tone: 'is-ok' },
  warn: { Icon: CircleAlert, tone: 'is-warn' },
  off: { Icon: Info, tone: 'is-off' },
};

interface HeaderProps {
  state: StatePayload | null;
  /** The newest image answer of the selected image mode, or null when it gave none. */
  visionStatus: string | null;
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

export const Header: React.FC<HeaderProps> = ({ state, visionStatus, isConnected, isRefreshing, activeTab, onRefresh, onTogglePlayPause, lastUpdatedAt, onMenuClick, tools }) => {
  const [now, setNow] = useState(() => Date.now());
  const maySimulate = useCan('simulate');
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const live = state?.feed_mode === 'live';
  const moves = clockMoves(state);
  const backend = !isConnected ? { text: 'Backend Offline', tone: 'is-bad' } : state ? { text: 'Backend Connected', tone: 'is-good' } : { text: 'Connecting…', tone: '' };
  // Without the backend nobody knows whether the clock still runs, and a press could not change it.
  const noPress = !maySimulate ? denyReason([], 'simulate') : isConnected ? '' : 'The last request to the backend failed, so the simulation cannot be started or paused now.';
  const abilities = !state ? [] : [
    { name: 'AI recommendations', ...capability('laya', state.laya_mode, state.last_laya_status, isConnected) },
    ...(state.vision_mode ? [{ name: 'Image analysis', ...capability('vision', state.vision_mode, visionStatus, isConnected) }] : []),
  ];
  const ability = LEVEL[worstLevel(abilities.map((item) => item.level))];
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
        <div className={`header-pill ${backend.tone}`} title={backend.text}>
          {isConnected ? <Wifi size={15} /> : <WifiOff size={15} />}<span>{backend.text}</span>
        </div>
        {state && <details className={`header-runtime-details ${ability.tone}`}>
          <summary title="Show which AI capabilities are available"><Brain size={15} /><span>AI Capabilities</span><ability.Icon size={13} aria-hidden /><span className="sh-sr">{abilities.map((item) => ` ${item.name}: ${item.text}.`).join('')}</span><ChevronDown size={13} /></summary>
          <div className="header-runtime-popover">{abilities.map((item) => <div key={item.name}><span>{item.name}</span><strong>{item.text}</strong></div>)}<LayaSwitch state={state} online={isConnected} onChanged={onRefresh} /></div>
        </details>}
        {state && <span className={`mode-tag feed-mode-tag ${live ? 'live' : ''}`} data-testid="feed-mode-label" title={live ? 'Weather, alerts and news are read from live feeds. Units and travel are simulated.' : 'Units, travel and outside feeds are simulated.'}>{live ? 'Live Feeds' : 'Simulation Environment'}</span>}
        {!live && state && <button className={`run-toggle ${moves && isConnected ? 'running' : ''}`} type="button" onClick={onTogglePlayPause} disabled={!!noPress} title={noPress || (moves ? 'Pause the simulation' : 'Start the clock and simulated travel. Travel then stays on until a reset.')}>{!isConnected ? 'Simulation Not Confirmed' : moves ? <><span className="status-dot" />Simulation Active</> : <><Play size={13} />{maySimulate ? 'Simulation Paused · Start' : 'Simulation Paused'}</>}{noPress && <span className="sh-sr"> {noPress}</span>}</button>}
        <div className="header-clock" title={`Simulation clock${simDate ? `, ${simDate}` : ''}`}><Clock3 size={13} /><span>{simDate && <span className="clock-date">{simDate} </span>}{simTime}</span></div>
        {age != null && <span className="header-freshness">Updated {age}s ago</span>}
        <button className="icon-button refresh-button" type="button" onClick={onRefresh} disabled={isRefreshing} aria-label="Refresh dashboard" title="Refresh dashboard">{isRefreshing ? <RefreshCw className="spin" size={17} /> : <RefreshCw size={17} />}</button>
        {tools}
      </div>
    </header>
  );
};
