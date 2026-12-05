import { useEffect, useState } from 'react';
import {
  Activity, ArrowDown, ArrowRight, BrainCircuit, Check, CircleDot, Clock3, Eye,
  FileCheck2, GitBranch, Layers3, MapPinned, Menu, Network,
  Radio, Route, ShieldCheck, Siren, Sparkles, Truck, X,
} from 'lucide-react';
import { ZONE_GEO } from '../data/peshawarZones';
import './landing.css';

const dashboardHref = '/dashboard';
const navItems = [
  ['Overview', '#overview'], ['Platform', '#platform'], ['Capabilities', '#capabilities'],
  ['Technology', '#technology'], ['About', '#about'],
] as const;

function CityNetworkVisual({ compact = false }: { compact?: boolean }) {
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
    'M 100 540 C 280 470 350 500 490 530 S 780 570 950 520',
  ];
  const nodes = [
    { x: 270, y: 255, color: '#22d3ee' }, { x: 435, y: 330, color: '#3b82f6' },
    { x: 650, y: 220, color: '#22d3ee' }, { x: 755, y: 420, color: '#22c55e' },
    { x: 360, y: 480, color: '#f59e0b' }, { x: 820, y: 145, color: '#3b82f6' },
  ];
  return (
    <div className={`city-visual ${compact ? 'city-visual-compact' : ''}`} aria-label="Schematic city-zone and response network visualization">
      <div className="city-visual-grid" />
      <svg className="city-svg" viewBox="0 0 1000 620" role="img" aria-label="Schematic illustration of Peshawar operational zones">
        <defs>
          <linearGradient id="network-road" x1="0" x2="1"><stop stopColor="#153454" /><stop offset=".5" stopColor="#24618a" /><stop offset="1" stopColor="#153454" /></linearGradient>
          <radialGradient id="city-wash"><stop stopColor="#12304b" stopOpacity=".7" /><stop offset="1" stopColor="#07101e" stopOpacity="0" /></radialGradient>
        </defs>
        <ellipse cx="500" cy="310" rx="470" ry="310" fill="url(#city-wash)" />
        <g className="zone-shapes">
          {ZONE_GEO.map((zone) => <polygon key={zone.id} points={zone.polygon.map(([lat, lon]) => project(lat, lon)).join(' ')} />)}
        </g>
        <g className="road-lines">
          {paths.map((d, i) => <path key={d} d={d} style={{ animationDelay: `${i * -1.8}s` }} />)}
          {paths.slice(0, 4).map((d, i) => <path key={`flow-${i}`} className="road-flow" d={d} style={{ animationDelay: `${i * -2.1}s` }} />)}
        </g>
        <g className="zone-labels">
          {ZONE_GEO.map((zone) => {
            const [x, y] = project(zone.centroid[0], zone.centroid[1]).split(',').map(Number);
            return <text key={zone.id} x={x} y={y}>{zone.name}</text>;
          })}
        </g>
        <g>
          {nodes.map((node, i) => <g key={`${node.x}-${node.y}`} className="map-node" style={{ animationDelay: `${i * .45}s` }}>
            <circle cx={node.x} cy={node.y} r="13" fill={node.color} opacity=".1" />
            <circle cx={node.x} cy={node.y} r="6" fill={node.color} opacity=".18" />
            <circle cx={node.x} cy={node.y} r="2.6" fill={node.color} />
          </g>)}
        </g>
      </svg>
      <div className="city-coordinate"><MapPinned size={13} /> PESHAWAR · SCHEMATIC ZONE NETWORK</div>
      {!compact && <>
        <div className="floating-readout readout-top"><span className="readout-icon cyan"><Radio size={15} /></span><div><small>CITY MONITORING</small><strong>Geospatial intelligence</strong></div><span className="readout-mark" /></div>
        <div className="floating-readout readout-middle"><span className="readout-icon blue"><BrainCircuit size={15} /></span><div><small>AI DECISION ENGINE</small><strong>Decision processing</strong></div><span className="readout-mark blue-mark" /></div>
        <div className="floating-readout readout-bottom"><span className="readout-icon green"><Truck size={15} /></span><div><small>RESOURCE NETWORK</small><strong>Fleet coordination</strong></div><span className="readout-mark green-mark" /></div>
        <div className="visual-caption">Conceptual illustration · not live operational data</div>
      </>}
    </div>
  );
}

function Reveal({ children, className = '' }: { children: React.ReactNode; className?: string }) {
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

  const closeMenu = () => setMenuOpen(false);
  return (
    <div className="jev-landing">
      <header className={`landing-nav ${scrolled ? 'landing-nav-scrolled' : ''}`}>
        <a className="landing-brand" href="#overview" aria-label="JevCity home" onClick={closeMenu}>
          <span className="landing-brand-mark"><Activity size={21} /></span>
          <span className="landing-brand-copy"><strong>JevCity</strong><small>Autonomous Decision Intelligence Platform</small></span>
        </a>
        <button className="landing-menu-toggle" type="button" aria-label={menuOpen ? 'Close menu' : 'Open menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen((value) => !value)}>{menuOpen ? <X /> : <Menu />}</button>
        <nav className={menuOpen ? 'landing-links landing-links-open' : 'landing-links'} aria-label="Landing page navigation">
          {navItems.map(([label, href]) => <a key={href} href={href} onClick={closeMenu}>{label}</a>)}
          <a className="nav-launch" href={dashboardHref}>Launch Command Center <ArrowRight size={15} /></a>
        </nav>
      </header>

      <main>
        <section className="hero-section" id="overview">
          <div className="hero-art"><CityNetworkVisual /></div>
          <div className="hero-shade" />
          <div className="hero-content">
            <Reveal>
              <span className="eyebrow"><span className="eyebrow-pulse" /> AUTONOMOUS DECISION INTELLIGENCE</span>
              <h1>Intelligence That<br /><span>Moves Cities Forward.</span></h1>
              <p className="hero-description">An intelligent urban operations platform that connects incident monitoring, AI-driven decision-making and emergency resource coordination into one unified system.</p>
              <div className="hero-actions"><a className="button-primary" href={dashboardHref}>Explore Command Center <ArrowRight size={17} /></a><a className="button-secondary" href="#platform">Discover the Platform <ArrowDown size={16} /></a></div>
              <div className="hero-capabilities"><span><BrainCircuit size={15} /> Intelligent Decision Engine</span><span><MapPinned size={15} /> City Monitoring</span><span><Route size={15} /> Emergency Coordination</span></div>
            </Reveal>
          </div>
          <div className="hero-bottom-line"><span>URBAN INTELLIGENCE · PESHAWAR</span><span>OBSERVE <i /> DECIDE <i /> COORDINATE</span></div>
        </section>

        <section className="section platform-section" id="platform">
          <div className="section-container platform-layout">
            <Reveal className="platform-art-wrap"><div className="platform-art-card"><CityNetworkVisual compact /><div className="art-tag"><MapPinned size={14} /> Connected city view</div></div></Reveal>
            <Reveal className="platform-copy">
              <span className="section-kicker">A CONNECTED OPERATIONAL PICTURE</span>
              <h2>One Intelligent Platform.<br /><span>A Connected City.</span></h2>
              <p className="section-lede">ADIP brings urban monitoring, autonomous decision intelligence and coordinated emergency response into a unified operational environment.</p>
              <div className="observe-list">
                <div><span className="step-number">01</span><div><h3>Observe</h3><p>Understand incidents and activity across the city's operational zones.</p></div><Eye size={19} /></div>
                <div><span className="step-number">02</span><div><h3>Decide</h3><p>Evaluate available incident information against decision policy and safety guardrails.</p></div><BrainCircuit size={19} /></div>
                <div><span className="step-number">03</span><div><h3>Coordinate</h3><p>Support emergency resource allocation and informed operational response.</p></div><Network size={19} /></div>
              </div>
            </Reveal>
          </div>
        </section>

        <section className="section capabilities-section" id="capabilities">
          <div className="section-container">
            <Reveal className="section-heading"><span className="section-kicker">THE JEVCITY PLATFORM</span><h2>Built for Intelligent<br /><span>City Operations.</span></h2><p className="section-lede">Connected tools for understanding incidents, weighing responses and keeping a clear record of decisions.</p></Reveal>
            <div className="capability-grid">
              <Reveal className="capability-card capability-featured"><div className="capability-visual decision-visual"><div className="decision-orbit"><span><BrainCircuit size={27} /></span><i /><i /><i /></div><div className="orbit-label label-a">POLICY</div><div className="orbit-label label-b">INCIDENT</div><div className="orbit-label label-c">RESPONSE</div></div><div className="capability-index">01 / DECISION INTELLIGENCE</div><h3>AI Decision Intelligence</h3><p>The LAYA decision engine evaluates incident details and current response context to produce a recommended operational decision.</p></Reveal>
              <Reveal className="capability-card"><div className="capability-icon cyan-icon"><MapPinned /></div><div className="capability-index">02 / GEOSPATIAL</div><h3>Smart City Monitoring</h3><p>Explore reported incidents, response resources and operational zones through an interactive Peshawar map.</p><div className="mini-route" /></Reveal>
              <Reveal className="capability-card"><div className="capability-icon blue-icon"><Siren /></div><div className="capability-index">03 / RESPONSE</div><h3>Emergency Resource Coordination</h3><p>View ambulance, fire, police, flood response and traffic management resources alongside incidents.</p><div className="resource-pips"><i /><i /><i /><i /><i /></div></Reveal>
              <Reveal className="capability-card"><div className="capability-icon amber-icon"><GitBranch /></div><div className="capability-index">04 / SCENARIO PLANNING</div><h3>What-If Simulation</h3><p>Run isolated counterfactual scenarios to explore how alternate conditions may affect decisions without mutating live state.</p></Reveal>
              <Reveal className="capability-card"><div className="capability-icon green-icon"><ShieldCheck /></div><div className="capability-index">05 / VERIFICATION</div><h3>Transparent Decision Auditing</h3><p>Review append-only audit entries and request verification of the cryptographic hash chain.</p></Reveal>
              <Reveal className="capability-card"><div className="capability-icon cyan-icon"><Eye /></div><div className="capability-index">06 / VISUAL EVIDENCE</div><h3>Vision Intelligence</h3><p>Attach and inspect vision analysis evidence as supporting incident context within the existing workflow.</p></Reveal>
            </div>
          </div>
        </section>

        <section className="section workflow-section" id="workflow">
          <div className="section-container">
            <Reveal className="section-heading centered"><span className="section-kicker">A TRACEABLE RESPONSE FLOW</span><h2>From Incident to<br /><span>Informed Decision.</span></h2><p className="section-lede">A clear operational sequence keeps people, policies and available resources in view.</p></Reveal>
            <div className="workflow-grid">
              {[
                [CircleDot, 'Incident Received', 'An incident is submitted or registered in the platform.'],
                [Layers3, 'Initial Evaluation', 'Available incident details and operational context are evaluated.'],
                [ShieldCheck, 'Policy & Safety Checks', 'Decision guardrails and input validation inform how the case proceeds.'],
                [BrainCircuit, 'Decision Generation', 'The LAYA engine generates a decision based on the available context.'],
                [Truck, 'Resource Coordination', 'Available emergency resources are considered for response allocation.'],
                [FileCheck2, 'Decision Recording', 'The resulting action and relevant audit information are recorded.'],
              ].map(([Icon, title, description], index) => {
                const WorkflowIcon = Icon as typeof CircleDot;
                return <Reveal className="workflow-step" key={title as string}><div className="workflow-node"><WorkflowIcon size={19} /><span>{String(index + 1).padStart(2, '0')}</span></div><h3>{title as string}</h3><p>{description as string}</p></Reveal>;
              })}
            </div>
            <p className="workflow-note"><ShieldCheck size={14} /> Some decisions may be held for human review or escalated according to the decision state.</p>
          </div>
        </section>

        <section className="section technology-section" id="technology">
          <div className="section-container technology-layout">
            <Reveal><span className="section-kicker">THE SYSTEM BEHIND THE VIEW</span><h2>Intelligence Powered by<br /><span>Connected Systems.</span></h2><p className="section-lede">Purpose-built components connect city context with response workflows, scenario testing and verifiable records.</p><a className="text-link" href={dashboardHref}>Explore the Command Center <ArrowRight size={16} /></a></Reveal>
            <Reveal className="architecture-card"><div className="architecture-center"><span><Activity size={23} /></span><strong>JevCity ADIP</strong><small>Operational intelligence</small></div><div className="architecture-lines" />{[
              [BrainCircuit, 'LAYA', 'Decision engine', 'tech-laya'], [Eye, 'Vision', 'Incident evidence', 'tech-vision'], [MapPinned, 'Geospatial', 'Leaflet · OpenStreetMap', 'tech-map'], [GitBranch, 'Simulation', 'Isolated scenarios', 'tech-sim'], [ShieldCheck, 'Audit', 'Hash-chain verification', 'tech-audit'], [Truck, 'Resources', 'Emergency fleet', 'tech-fleet'],
            ].map(([Icon, title, detail, cls]) => { const TechIcon = Icon as typeof BrainCircuit; return <div className={`tech-node ${cls as string}`} key={title as string}><span><TechIcon size={17} /></span><div><strong>{title as string}</strong><small>{detail as string}</small></div></div>; })}</Reveal>
          </div>
        </section>

        <section className="section accountability-section" id="about">
          <div className="section-container accountability-layout">
            <Reveal className="accountability-art"><div className="account-ring ring-one" /><div className="account-ring ring-two" /><div className="account-core"><ShieldCheck size={37} /></div><div className="account-chip chip-one"><Check size={13} /> Decision trail</div><div className="account-chip chip-two"><Clock3 size={13} /> Human review</div><div className="account-chip chip-three"><GitBranch size={13} /> Scenario testing</div></Reveal>
            <Reveal><span className="section-kicker">RESPONSIBLE OPERATIONS</span><h2>Intelligence With<br /><span>Accountability.</span></h2><p className="section-lede">Operational decisions need context, oversight and records that can be checked. JevCity brings those elements into the same workflow.</p><div className="accountability-points"><p><ShieldCheck size={18} /><span><strong>Policy-aware decisions</strong><small>Decision guardrails and input validation are part of the operational flow.</small></span></p><p><Activity size={18} /><span><strong>Human oversight</strong><small>Records can be held for review, escalated or overridden through the existing workflow.</small></span></p><p><FileCheck2 size={18} /><span><strong>Verifiable records</strong><small>Audit entries are append-only and their cryptographic chain can be verified.</small></span></p><p><GitBranch size={18} /><span><strong>Isolated scenario testing</strong><small>What-if runs are dry runs that do not mutate live operational state.</small></span></p></div></Reveal>
          </div>
        </section>

        <section className="section preview-section" id="command-center">
          <div className="section-container preview-layout"><Reveal className="preview-copy"><span className="section-kicker">THE OPERATIONAL WORKSPACE</span><h2>See the City Through<br /><span>a Smarter Lens.</span></h2><p className="section-lede">The JevCity Command Center brings map monitoring, incident inspection, fleet availability, decision activity and audit tools into one workspace.</p><ul className="preview-points"><li><Check size={15} /> Interactive city map and incident selection</li><li><Check size={15} /> Fleet deployment and response controls</li><li><Check size={15} /> Decision inspection and audit trail</li></ul><a className="button-primary" href={dashboardHref}>Enter Command Center <ArrowRight size={17} /></a></Reveal>
            <Reveal className="dashboard-preview-wrap"><div className="dashboard-preview"><div className="preview-topbar"><div className="preview-brand-dot" /><span>JevCity <small>/ Command Center</small></span><div className="preview-top-status"><i /> Connected status appears in app</div></div><div className="preview-body"><div className="preview-sidebar"><i className="selected" /><i /><i /><i /></div><div className="preview-content"><div className="preview-title"><span>City Operations Overview</span><small>LIVE DATA · SHOWN IN APPLICATION</small></div><div className="preview-metrics"><i /><i /><i /><i /></div><div className="preview-panels"><div className="preview-map"><CityNetworkVisual compact /><span className="preview-label">Live City Monitoring</span></div><div className="preview-list"><span>Active Incidents</span><i /><i /><i /><i /></div></div><div className="preview-lower"><span>Emergency Fleet Availability</span><span>AI Decision Activity</span></div></div></div><div className="preview-stamp"><Sparkles size={13} /> Interface preview · no live metrics shown</div></div></Reveal>
          </div>
        </section>

        <section className="final-cta"><div className="cta-network" /><div className="section-container cta-content"><Reveal><span className="section-kicker">JEVCITY · AUTONOMOUS DECISION INTELLIGENCE</span><h2>Cities Deserve<br /><span>Smarter Decisions.</span></h2><p>Explore how urban monitoring, operational decisions and emergency resource coordination come together in JevCity.</p><a className="button-primary" href={dashboardHref}>Launch JevCity <ArrowRight size={17} /></a></Reveal><div className="cta-orbit" aria-hidden="true"><Network /><span /><span /><span /></div></div></section>
      </main>

      <footer className="landing-footer"><div className="section-container footer-main"><a className="landing-brand" href="#overview"><span className="landing-brand-mark"><Activity size={20} /></span><span className="landing-brand-copy"><strong>JevCity</strong><small>Autonomous Decision Intelligence Platform</small></span></a><div className="footer-links"><a href="#overview">Overview</a><a href="#capabilities">Capabilities</a><a href="#technology">Technology</a><a href={dashboardHref}>Launch Command Center <ArrowRight size={14} /></a></div></div><div className="section-container footer-bottom"><span>© {new Date().getFullYear()} JevCity · ADIP</span><span>Urban operations intelligence for Peshawar</span></div></footer>
    </div>
  );
}
