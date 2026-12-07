import { useEffect, useState, type ReactNode } from 'react';
import {
  Activity, ArrowDown, ArrowRight, BrainCircuit, CircleDot,
  FileCheck2, GitBranch, MapPinned, Menu, ShieldCheck, Siren,
  Truck, X,
} from 'lucide-react';
import { ZONE_GEO } from '../data/peshawarZones';
import './landing.css';

const dashboardHref = '/dashboard';
const navItems = [
  ['Overview', '#overview'], ['Platform', '#platform'],
  ['Technology', '#technology'], ['About', '#about'],
] as const;

function CityNetworkVisual() {
  const project = (lat: number, lon: number) => {
    const x = ((lon - 71.43) / (71.70 - 71.43)) * 1000;
    const y = ((34.06 - lat) / (34.06 - 33.96)) * 620;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  };
  const paths = [
    'M 0 90 C 180 130 240 220 370 250 S 660 220 1000 290',
    'M 60 620 C 160 480 230 390 340 330 S 520 180 740 150 910 90 1000 20',
    'M 0 360 C 190 330 310 350 480 410 S 760 470 1000 420',
    'M 180 0 C 230 170 340 220 420 330 S 560 500 600 620',
    'M 800 0 C 750 170 810 250 740 350 S 760 510 840 620',
    'M 0 210 C 220 250 260 150 440 170 S 710 270 1000 170',
  ];
  const nodes = [
    { x: 270, y: 255, color: '#22d3ee' }, { x: 435, y: 330, color: '#3b82f6' },
    { x: 650, y: 220, color: '#22d3ee' }, { x: 755, y: 420, color: '#22c55e' },
    { x: 360, y: 480, color: '#f59e0b' }, { x: 820, y: 145, color: '#3b82f6' },
  ];
  return <div className="city-visual" aria-label="Schematic Peshawar zone and response network">
    <div className="city-visual-grid" />
    <svg className="city-svg" viewBox="0 0 1000 620" role="img" aria-label="Schematic city-zone illustration">
      <defs>
        <linearGradient id="network-road" x1="0" x2="1"><stop stopColor="#153454" /><stop offset=".5" stopColor="#24618a" /><stop offset="1" stopColor="#153454" /></linearGradient>
        <radialGradient id="city-wash"><stop stopColor="#12304b" stopOpacity=".7" /><stop offset="1" stopColor="#07101e" stopOpacity="0" /></radialGradient>
      </defs>
      <ellipse cx="500" cy="310" rx="470" ry="310" fill="url(#city-wash)" />
      <g className="zone-shapes">{ZONE_GEO.map((zone) => <polygon key={zone.id} points={zone.polygon.map(([lat, lon]) => project(lat, lon)).join(' ')} />)}</g>
      <g className="road-lines">
        {paths.map((d) => <path key={d} d={d} />)}
        {paths.slice(0, 4).map((d, i) => <path key={`flow-${i}`} className="road-flow" d={d} style={{ animationDelay: `${i * -2}s` }} />)}
      </g>
      <g className="zone-labels">{ZONE_GEO.map((zone) => { const [x, y] = project(...zone.centroid).split(',').map(Number); return <text key={zone.id} x={x} y={y}>{zone.name}</text>; })}</g>
      {nodes.map((node, i) => <g key={node.x} className="map-node" style={{ animationDelay: `${i * .4}s` }}><circle cx={node.x} cy={node.y} r="13" fill={node.color} opacity=".1" /><circle cx={node.x} cy={node.y} r="5" fill={node.color} opacity=".35" /><circle cx={node.x} cy={node.y} r="2.5" fill={node.color} /></g>)}
    </svg>
    <div className="city-coordinate"><MapPinned size={13} /> PESHAWAR · SCHEMATIC ZONE NETWORK</div>
  </div>;
}

function Reveal({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`jc-reveal ${className}`}>{children}</div>;
}

export function LandingPage() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 18);
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => { if (entry.isIntersecting) { entry.target.classList.add('is-visible'); observer.unobserve(entry.target); } });
    }, { threshold: .12 });
    document.querySelectorAll('.jc-reveal').forEach((element) => observer.observe(element));
    return () => { window.removeEventListener('scroll', handleScroll); observer.disconnect(); };
  }, []);

  return <div className="jev-landing">
    <header className={`landing-nav ${scrolled ? 'landing-nav-scrolled' : ''}`}>
      <a className="landing-brand" href="#overview" aria-label="JevCity home"><span className="landing-brand-mark"><Activity size={21} /></span><span className="landing-brand-copy"><strong>JevCity</strong><small>Autonomous Decision Intelligence Platform</small></span></a>
      <button className="landing-menu-toggle" type="button" aria-label={menuOpen ? 'Close menu' : 'Open menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen((value) => !value)}>{menuOpen ? <X /> : <Menu />}</button>
      <nav className={menuOpen ? 'landing-links landing-links-open' : 'landing-links'} aria-label="Landing page navigation">
        {navItems.map(([label, href]) => <a key={href} href={href} onClick={() => setMenuOpen(false)}>{label}</a>)}
        <a className="nav-launch" href={dashboardHref}>Launch Command Center <ArrowRight size={15} /></a>
      </nav>
    </header>

    <main>
      <section className="hero-section" id="overview">
        <div className="hero-art"><CityNetworkVisual /></div><div className="hero-shade" />
        <div className="hero-content"><Reveal>
          <span className="eyebrow"><span className="eyebrow-pulse" /> AUTONOMOUS DECISION INTELLIGENCE</span>
          <h1>Intelligence That<br /><span>Moves Cities Forward.</span></h1>
          <p className="hero-description">An autonomous decision intelligence platform connecting smart-city monitoring, AI-driven decisions and emergency response coordination.</p>
          <div className="hero-actions"><a className="button-primary" href={dashboardHref}>Explore Command Center <ArrowRight size={17} /></a><a className="button-secondary" href="#platform">Discover the Platform <ArrowDown size={16} /></a></div>
        </Reveal></div>
        <div className="hero-bottom-line"><span>URBAN INTELLIGENCE · PESHAWAR</span><span>OBSERVE <i /> DECIDE <i /> COORDINATE</span></div>
      </section>

      <section className="section capabilities-section" id="platform">
        <div className="section-container">
          <Reveal className="section-heading"><span className="section-kicker">THE JEVCITY PLATFORM</span><h2>Intelligent tools for<br /><span>city operations.</span></h2><p>One operational workspace for city context, emergency response and accountable decisions.</p></Reveal>
          <div className="capability-grid">
            <Reveal className="capability-card capability-featured"><div className="capability-visual decision-visual"><div className="decision-orbit"><span><BrainCircuit size={27} /></span><i /><i /><i /></div><div className="orbit-label label-a">POLICY</div><div className="orbit-label label-b">INCIDENT</div><div className="orbit-label label-c">RESPONSE</div></div><div><div className="capability-index">01 / DECISION INTELLIGENCE</div><h3>AI Decision Intelligence</h3><p>LAYA evaluates available incident and response context to generate operational decisions.</p></div></Reveal>
            <Reveal className="capability-card"><div className="capability-icon cyan-icon"><MapPinned /></div><div className="capability-index">02 / GEOSPATIAL</div><h3>Smart City Monitoring</h3><p>Explore reported incidents, operational zones and response resources on the Peshawar map.</p><div className="mini-route" /></Reveal>
            <Reveal className="capability-card"><div className="capability-icon blue-icon"><Siren /></div><div className="capability-index">03 / RESPONSE</div><h3>Emergency Resource Coordination</h3><p>Coordinate ambulance, fire, police, flood response and traffic units.</p><div className="resource-pips"><i /><i /><i /><i /><i /></div></Reveal>
            <Reveal className="capability-card"><div className="capability-icon amber-icon"><GitBranch /></div><div className="capability-index">04 / SCENARIO PLANNING</div><h3>What-If Simulation</h3><p>Explore isolated scenarios without changing live operational state.</p></Reveal>
            <Reveal className="capability-card"><div className="capability-icon green-icon"><ShieldCheck /></div><div className="capability-index">05 / VERIFICATION</div><h3>Transparent AI Auditing</h3><p>Review append-only decision records and verify their cryptographic hash chain.</p></Reveal>
          </div>
          <div className="technology-strip" id="technology"><span>CONNECTED TECHNOLOGY</span><p>LAYA decision engine <i /> Vision analysis <i /> Leaflet &amp; OpenStreetMap <i /> Simulation <i /> Hash-chain audit</p></div>
        </div>
      </section>

      <section className="section workflow-section">
        <div className="section-container">
          <Reveal className="section-heading workflow-heading"><span className="section-kicker">HOW ADIP WORKS</span><h2>From incident to<br /><span>recorded decision.</span></h2></Reveal>
          <div className="workflow-grid">
            {[[CircleDot, 'Incident Detection'], [BrainCircuit, 'AI Analysis'], [ShieldCheck, 'Policy Screening'], [Truck, 'Resource Allocation'], [FileCheck2, 'Decision Recording']].map(([Icon, title], index) => { const StageIcon = Icon as typeof CircleDot; return <Reveal className="workflow-step" key={title as string}><div className="workflow-node"><StageIcon size={19} /><span>{String(index + 1).padStart(2, '0')}</span></div><h3>{title as string}</h3></Reveal>; })}
          </div>
          <p className="workflow-note"><ShieldCheck size={14} /> Decisions may be held for human review or escalated.</p>
        </div>
      </section>

      <section className="section preview-section" id="command-center">
        <div className="section-container preview-layout">
          <Reveal className="preview-copy"><span className="section-kicker">THE OPERATIONAL WORKSPACE</span><h2>See the city through<br /><span>a smarter lens.</span></h2><p>The Command Center brings the interactive map, incident inspection, fleet deployment, decision activity and audit tools together.</p><a className="button-primary" href={dashboardHref}>Launch Command Center <ArrowRight size={17} /></a></Reveal>
          <Reveal className="dashboard-preview-wrap"><div className="dashboard-preview">
            <div className="preview-topbar"><div className="preview-brand-dot" /><span>JevCity <small>/ Command Center</small></span><div className="preview-top-status"><i /> Operational status in app</div></div>
            <div className="preview-body"><div className="preview-sidebar"><i className="selected" /><i /><i /><i /></div><div className="preview-content">
              <div className="preview-title"><span>City Operations Overview</span><small>INTERFACE PREVIEW</small></div>
              <div className="preview-metrics"><span>Incidents</span><span>Decisions</span><span>Fleet</span><span>Safety</span></div>
              <div className="preview-panels"><div className="preview-map"><CityNetworkVisual /><span className="preview-label">Live City Monitoring</span></div><div className="preview-list"><span>Active Incidents</span><i /><i /><i /><i /></div></div>
              <div className="preview-lower"><span>Emergency Fleet Availability</span><span>AI Decision Activity</span></div>
            </div></div>
            <div className="preview-stamp">Illustrative interface · no operational data shown</div>
          </div></Reveal>
        </div>
      </section>
    </main>

    <footer className="landing-footer" id="about"><div className="section-container footer-main"><a className="landing-brand" href="#overview"><span className="landing-brand-mark"><Activity size={20} /></span><span className="landing-brand-copy"><strong>JevCity</strong><small>Autonomous Decision Intelligence Platform</small></span></a><p>Urban intelligence for coordinated city operations.</p><nav className="footer-links" aria-label="Footer navigation"><a href="#overview">Overview</a><a href="#platform">Platform</a><a href="#technology">Technology</a><a href={dashboardHref}>Command Center <ArrowRight size={14} /></a></nav></div><div className="section-container footer-bottom"><span>© 2026 JevCity · ADIP</span><span>Peshawar, Pakistan</span></div></footer>
  </div>;
}
