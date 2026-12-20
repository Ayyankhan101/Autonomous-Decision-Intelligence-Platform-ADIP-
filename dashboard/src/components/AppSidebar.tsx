import { useRef, useState } from 'react';
import type React from 'react';
import { Activity, Boxes, GitBranch, LayoutDashboard, MapPinned, Pin, PinOff, ShieldCheck, X } from 'lucide-react';
import type { DashboardMode } from '../types/dashboard';

export type DashboardTab = 'flow' | 'command' | 'operations' | 'cityops' | 'whatif' | 'audit';

interface AppSidebarProps {
  activeTab: DashboardTab;
  mode: DashboardMode;
  setActiveTab: (tab: DashboardTab) => void;
  pinned: boolean;
  onTogglePinned: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: { id: DashboardTab; label: string; description: string; icon: typeof LayoutDashboard }[] = [
  { id: 'flow', label: 'Decision Flow', description: 'Incident to outcome', icon: Activity },
  { id: 'command', label: 'Dashboard', description: 'City at a glance', icon: LayoutDashboard },
  { id: 'operations', label: 'City Operations', description: 'Live map and incidents', icon: MapPinned },
  { id: 'cityops', label: '3D City View', description: 'Explore the digital twin', icon: Boxes },
  { id: 'whatif', label: 'What-if Simulation', description: 'Test a response scenario', icon: GitBranch },
  { id: 'audit', label: 'Trust & Audit', description: 'Decision evidence and records', icon: ShieldCheck },
];

export const AppSidebar: React.FC<AppSidebarProps> = ({ activeTab, mode, setActiveTab, pinned, onTogglePinned, mobileOpen, onCloseMobile }) => {
  const [pointerInside, setPointerInside] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const pointerInteraction = useRef(false);
  const expanded = pinned || pointerInside || focusWithin || mobileOpen;
  const visibleItems = NAV_ITEMS.filter(({ id }) => mode === 'presenter' ? id === 'flow' : id !== 'flow');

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
            {expanded && <div className="brand-copy"><strong>JevCity</strong><span>Autonomous Decision Intelligence Platform</span></div>}
            <button className="sidebar-mobile-close" type="button" onClick={onCloseMobile} aria-label="Close navigation"><X size={18} /></button>
          </div>
          <button className="collapse-button" type="button" onClick={(event) => { if (event.detail > 0) setFocusWithin(false); onTogglePinned(); }} aria-label={pinned ? 'Unpin sidebar' : 'Pin sidebar open'} aria-pressed={pinned} title={pinned ? 'Unpin sidebar' : 'Pin sidebar open'}>
            {pinned ? <PinOff size={17} /> : <Pin size={17} />}
            {expanded && <span>{pinned ? 'Unpin sidebar' : 'Pin sidebar open'}</span>}
          </button>
        </div>
        <div className="sidebar-middle">
          {expanded && <div className="nav-section-label">WORKSPACE</div>}
          <nav className="sidebar-nav" aria-label="Main navigation">
            {visibleItems.map(({ id, label, description, icon: Icon }) => (
              <button key={id} type="button" className={`nav-item ${activeTab === id ? 'active' : ''}`} onClick={(event) => { if (event.detail > 0) setFocusWithin(false); setActiveTab(id); onCloseMobile(); }} aria-current={activeTab === id ? 'page' : undefined} title={expanded ? undefined : label}>
                <Icon size={19} strokeWidth={1.8} />
                {expanded && <span className="nav-copy"><strong>{label}</strong><small>{description}</small></span>}
                {!expanded && <span className="nav-tooltip">{label}</span>}
              </button>
            ))}
          </nav>
        </div>
        <div className="sidebar-bottom">
          <div className="platform-badge" role="status" aria-label="ADIP operations workspace active">
            <span className="platform-dot" />
            {expanded && <div><strong>ADIP platform</strong><small>Operations workspace</small></div>}
          </div>
        </div>
      </aside>
    </>
  );
};
