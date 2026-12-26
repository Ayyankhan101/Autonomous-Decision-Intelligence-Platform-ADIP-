import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import { Activity, Box, History, LayoutDashboard, MapPinned, Pin, PinOff, Presentation, Settings, ShieldCheck, X } from 'lucide-react';
import { PAGES, type DashboardTab } from '../lib/views';

interface AppSidebarProps {
  activeTab: DashboardTab;
  setActiveTab: (tab: DashboardTab) => void;
  /** Open cases that wait for a person. Shown on every page, also when the sidebar is a rail. */
  waiting: number;
  pinned: boolean;
  onTogglePinned: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  /** Search, help, notifications and the account, for a page that has no header (the Presenter). */
  tools?: React.ReactNode;
}

const NAV_ITEMS: { id: DashboardTab; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', icon: LayoutDashboard },
  { id: 'operations', icon: MapPinned },
  { id: 'cityops', icon: Box },
  { id: 'flow', icon: Presentation },
  { id: 'history', icon: History },
  { id: 'audit', icon: ShieldCheck },
  { id: 'settings', icon: Settings },
];

export const AppSidebar: React.FC<AppSidebarProps> = ({ activeTab, setActiveTab, waiting, pinned, onTogglePinned, mobileOpen, onCloseMobile, tools }) => {
  const [pointerInside, setPointerInside] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const pointerInteraction = useRef(false);
  const expanded = pinned || pointerInside || focusWithin || mobileOpen;

  // The phone drawer closes on Escape, and the focus goes back to the button that opened it.
  const closeMobile = useRef(onCloseMobile);
  useEffect(() => {
    closeMobile.current = onCloseMobile;
  });
  useEffect(() => {
    if (!mobileOpen) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      closeMobile.current();
      if (opener?.isConnected) opener.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  const handleMouseEnter = () => {
    if (window.matchMedia('(min-width: 901px)').matches) setPointerInside(true);
  };
  const handleFocus = () => {
    if (!pointerInteraction.current) setFocusWithin(true);
  };
  const handleBlur: React.FocusEventHandler<HTMLElement> = (event) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusWithin(false);
  };

  return (
    <>
      {mobileOpen && <button className="sidebar-scrim" type="button" onClick={onCloseMobile} aria-label="Close navigation" />}
      <aside
        className={`app-sidebar ${expanded ? 'is-expanded' : ''} ${pinned ? 'is-pinned' : ''} ${mobileOpen ? 'mobile-open' : ''}`}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={() => { setPointerInside(false); pointerInteraction.current = false; }}
        onPointerDownCapture={() => { pointerInteraction.current = true; }}
        onKeyDownCapture={() => { pointerInteraction.current = false; }}
        onFocusCapture={handleFocus}
        onBlurCapture={handleBlur}
      >
        <div className="sidebar-top">
          <div className="sidebar-brand">
            <div className="brand-mark"><Activity size={20} /></div>
            {expanded && <div className="brand-copy"><strong>JevCity</strong><span>Decision platform (ADIP)</span></div>}
            <button className="sidebar-mobile-close" type="button" onClick={onCloseMobile} aria-label="Close navigation"><X size={18} /></button>
          </div>
        </div>
        <div className="sidebar-middle">
          <nav className="sidebar-nav" aria-label="Main navigation">
            {NAV_ITEMS.map(({ id, icon: Icon }) => {
              const { name, hint } = PAGES[id];
              const count = id === 'operations' && waiting > 0 ? waiting : 0;
              return (
                <button key={id} type="button" className={`nav-item ${activeTab === id ? 'active' : ''}`} onClick={(event) => { if (event.detail > 0) setFocusWithin(false); setActiveTab(id); onCloseMobile(); }} aria-current={activeTab === id ? 'page' : undefined} aria-label={count ? `${name}, ${count} waiting for a person` : name} title={expanded ? undefined : name}>
                  <Icon size={19} strokeWidth={1.8} aria-hidden />
                  {expanded && <span className="nav-copy"><strong>{name}</strong><small>{hint}</small></span>}
                  {count > 0 && <span className="nav-count" title={`${count} waiting for a person`}>{count}</span>}
                  {!expanded && <span className="nav-tooltip">{name}</span>}
                </button>
              );
            })}
          </nav>
        </div>
        <div className="sidebar-bottom">
          {tools && <div className="sh-side-tools">{tools}</div>}
          <button className="collapse-button" type="button" onClick={(event) => { if (event.detail > 0) setFocusWithin(false); onTogglePinned(); }} aria-label={pinned ? 'Unpin sidebar' : 'Pin sidebar open'} aria-pressed={pinned} title={pinned ? 'Unpin sidebar' : 'Pin sidebar open'}>
            {pinned ? <PinOff size={17} aria-hidden /> : <Pin size={17} aria-hidden />}
            {expanded && <span>{pinned ? 'Unpin sidebar' : 'Pin sidebar open'}</span>}
          </button>
        </div>
      </aside>
    </>
  );
};
