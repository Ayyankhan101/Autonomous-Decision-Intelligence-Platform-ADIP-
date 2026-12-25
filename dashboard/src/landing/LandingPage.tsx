import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUpRight, Layers, MapPin, Menu, Pause, Play, X } from 'lucide-react';
import { ThemeButton } from '../components/ThemeButton';
import { CityNetworkVisual } from './CityNetworkVisual';
import { DecisionLab } from './DecisionLab';
import { Architecture, Capabilities, Responsibility } from './Platform';
import preview from './command-center.png';
import './landing.css';

const year = new Date().getFullYear();
const dashboardHref = '/dashboard';
const navItems = [
  ['Overview', '#overview'],
  ['Platform', '#platform'],
  ['Decision Intelligence', '#intelligence'],
  ['Technology', '#technology'],
  ['About', '#about'],
] as const;

function Brand() {
  return (
    <a className="jc-brand" href="#overview" aria-label="JevCity home">
      <svg width="37" height="40" viewBox="0 0 38 40" fill="none" aria-hidden="true">
        <path d="M2 11 18.8 1 36 11 29 15 19 9 9 15Z" fill="#65e4ff" />
        <path d="M2 15 9 19 9 26 15 29.5 15 15 19 12.6 23 15 23 34.6 19 37 2 27Z" fill="#49aafe" />
        <path d="M26 17.5 36 11.5V27L26 33Z" fill="#7475ff" />
      </svg>
      JevCity
    </a>
  );
}

function Launch({ children = 'Open the Dashboard' }: { children?: string }) {
  return (
    <a className="jc-action" href={dashboardHref}>
      {children} <ArrowUpRight size={18} />
    </a>
  );
}

function Navigation() {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState('#overview');
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const links = navItems.map(([, href]) => document.querySelector(href)!);
    function track() {
      const item = links.filter((link) => link.getBoundingClientRect().top < window.innerHeight * 0.4).at(-1);
      setActive('#' + (item?.id ?? 'overview'));
    }
    track();
    window.addEventListener('scroll', track, { passive: true });
    return () => window.removeEventListener('scroll', track);
  }, []);
  return (
    <header
      className="jc-nav"
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          setOpen(false);
          toggle.current?.focus();
        }
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onClick={(e) => {
        if ((e.target as Element).closest('a')) setOpen(false);
      }}
    >
      <div className="jc-wrap">
        <Brand />
        <button
          className="jc-menu"
          type="button"
          ref={toggle}
          aria-expanded={open}
          aria-controls="jc-links"
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setOpen(!open)}
        >
          {open ? <X /> : <Menu />}
        </button>
        <nav className={open ? 'jc-open' : ''} id="jc-links" aria-label="Landing page navigation">
          {navItems.map(([text, link]) => (
            <a href={link} key={link} aria-current={link === active ? 'location' : undefined}>
              {text}
            </a>
          ))}
          <Launch />
        </nav>
        <ThemeButton className="jc-theme" />
      </div>
    </header>
  );
}

function Reveal({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`jc-reveal ${className}`}>{children}</div>;
}

function Hero({ paused, onPause }: { paused: boolean; onPause: () => void }) {
  const [labels, setLabels] = useState(true);
  const art = useRef<HTMLDivElement>(null);
  function pan(event: MouseEvent) {
    if (paused || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const x = event.clientX / window.innerWidth - 0.5,
      y = event.clientY / window.innerHeight - 0.5;
    art.current!.style.transform = `translate3d(${x * 16}px,${y * 11}px,0)`;
  }
  return (
    <section
      className="jc-hero"
      id="overview"
      onMouseMove={pan}
      onMouseLeave={() => {
        art.current!.style.transform = '';
      }}
    >
      <div className={`jc-art ${labels ? '' : 'jc-unmarked'}`} ref={art}>
        <CityNetworkVisual />
      </div>
      <div className="jc-wrap jc-intro">
        <div className="jc-kicker">Autonomous Decision Intelligence</div>
        <h1>
          When cities face
          <br />
          chaos, intelligence
          <br />
          <em>brings clarity.</em>
        </h1>
        <p>
          Observe incidents. Evaluate uncertainty.
          <br />
          Coordinate resources. Justify every decision.
        </p>
        <div className="jc-actions">
          <Launch />
          <a className="jc-explore" href="#intelligence">
            Explore the Intelligence <ArrowDown size={17} />
          </a>
        </div>
      </div>
      <div className="jc-wrap jc-telemetry">
        <div>
          <MapPin size={15} /> Peshawar <b>·</b> Simulation environment <b>·</b> Educational research
          prototype
        </div>
        <div className="jc-tools">
          <button
            type="button"
            aria-label="Show city annotations"
            aria-pressed={labels}
            title={labels ? 'Hide city annotations' : 'Show city annotations'}
            onClick={() => setLabels(!labels)}
          >
            <Layers size={18} />
          </button>
          <button
            type="button"
            aria-label={paused ? 'Resume motion' : 'Pause motion'}
            title={paused ? 'Resume motion' : 'Pause motion'}
            onClick={onPause}
          >
            {paused ? <Play size={17} /> : <Pause size={17} />}
          </button>
        </div>
      </div>
    </section>
  );
}

function Showcase() {
  return (
    <section className="jc-section jc-wrap jc-showcase" id="command-center">
      <Reveal>
        <div className="jc-kicker">Dashboard</div>
        <h2>See the city through a smarter lens.</h2>
        <p>
          Start with the city overview. Open an incident to compare the model’s advice with the policy
          decision, then follow the response on the map.
        </p>
        <Launch />
      </Reveal>
      <Reveal className="jc-screen">
        <figure>
          <img
            src={preview}
            width="1366"
            height="768"
            loading="lazy"
            alt="JevCity dashboard with simulation status, fleet availability, review queue and active incidents"
          />
          <figcaption>
            <span>Dashboard capture · Paused simulation</span>
            <span>Review queue &amp; incidents</span>
          </figcaption>
        </figure>
      </Reveal>
    </section>
  );
}

export function LandingPage() {
  const [paused, setPaused] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new IntersectionObserver((entries) =>
      entries.forEach((entry) => {
        entry.target.classList.toggle('jc-in-view', entry.isIntersecting);
        if (entry.isIntersecting) entry.target.classList.add('jc-seen');
      }),
    );
    root
      .current!.querySelectorAll('.jc-reveal, .jc-section, .jc-hero, .jc-close')
      .forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);
  function navigate(e: MouseEvent) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const link = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!link) return;
    const target = document.getElementById(link.hash.slice(1));
    if (!target) return;
    e.preventDefault();
    if (location.hash !== link.hash) history.pushState(null, '', link.hash);
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }
  return (
    <div className={`jev-landing ${paused ? 'jc-paused' : ''}`} ref={root} onClick={navigate}>
      <Navigation />
      <main>
        <Hero paused={paused} onPause={() => setPaused(!paused)} />
        <Capabilities />
        <DecisionLab />
        <Architecture />
        <Responsibility />
        <Showcase />
        <section className="jc-close">
          <CityNetworkVisual compact />
          <Reveal className="jc-wrap">
            <h2>
              Every incident tells a story.
              <br />
              <em>Every decision leaves a trace.</em>
            </h2>
            <p>
              Explore how intelligent systems can reason under uncertainty, coordinate limited resources, and
              remain accountable.
            </p>
            <Launch />
          </Reveal>
        </section>
      </main>
      <footer className="jc-wrap">
        <div>
          <Brand />
          <nav aria-label="Footer navigation">
            {navItems.map(([text, href]) => (
              <a key={href} href={href}>
                {text}
              </a>
            ))}
            <a href={dashboardHref}>Dashboard</a>
          </nav>
        </div>
        <div>
          <p>
            JevCity is an educational research prototype. It is not intended for real-world emergency dispatch
            or operational decision-making.
          </p>
          <span>© {year} JevCity · ADIP</span>
        </div>
      </footer>
    </div>
  );
}
