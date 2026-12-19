import { useState } from 'react';
import { DecisionFlow } from './DecisionFlow';
import { useDashboardData } from '../hooks/useDashboardData';

const DIRECTIONS = [
  {
    id: 'research-lab',
    name: 'Research Lab',
    descriptor: 'Light · analytical · data-forward',
    summary: 'Warm paper, measured teal accents, IBM Plex typography, and precise confidence charts.',
    colors: ['#f1f1e9', '#18333b', '#087e79', '#bd7b25'],
  },
  {
    id: 'civic-operations',
    name: 'Civic Operations',
    descriptor: 'Dark · spatial · operational',
    summary: 'Deep navy, flatter surfaces, clear status colors, and a city-route visual language.',
    colors: ['#071421', '#e4edf2', '#4ca9df', '#47c99b'],
  },
  {
    id: 'editorial-briefing',
    name: 'Editorial Briefing',
    descriptor: 'Warm · typographic · presenter-led',
    summary: 'Stone paper, serif headlines, a strong blue accent, and deliberate page-like transitions.',
    colors: ['#f6f3ec', '#252b31', '#315eb5', '#bd6c3b'],
  },
  {
    id: 'signal-spine',
    name: 'Signal Spine',
    descriptor: 'Futuristic · focused · kinetic',
    summary: 'An ink-dark canvas, luminous cyan signal, mono telemetry labels, and a clear active stage.',
    colors: ['#050b12', '#e4f6ff', '#55e6ff', '#a8ffcf'],
  },
  {
    id: 'civic-hologram',
    name: 'Civic Hologram',
    descriptor: 'Spatial · mapped · responsive',
    summary: 'A midnight map-grid, ice-blue route accents, lime response signals, and spatially framed evidence.',
    colors: ['#09131c', '#e3f2f5', '#70d9ff', '#d4ff79'],
  },
  {
    id: 'atlas-hologram',
    name: 'Atlas Hologram',
    descriptor: 'Topographic · layered · precise',
    summary: 'A deep cartographic field with contour lines, cyan route cues, and amber incident markers.',
    colors: ['#071923', '#e2f4f5', '#58d7ed', '#ffc36c'],
  },
  {
    id: 'aurora-route',
    name: 'Aurora Route',
    descriptor: 'Atmospheric · luminous · guided',
    summary: 'A blue-hour canvas, violet-to-cyan route signal, and a soft horizon glow behind the active step.',
    colors: ['#0b1020', '#edf1ff', '#8b83ff', '#53e9f2'],
  },
  {
    id: 'daylight-dispatch',
    name: 'Daylight Dispatch',
    descriptor: 'Bright · spatial · field-ready',
    summary: 'A clear mist-toned map surface with deep ink labels, jade routes, and high-visibility markers.',
    colors: ['#eaf3f1', '#14333b', '#087f78', '#c36e32'],
  },
  {
    id: 'trust-graph',
    name: 'Trust Graph',
    descriptor: 'Connected · transparent · precise',
    summary: 'Cool pale surfaces, connected evidence cues, and crisp cobalt, emerald, and violet signals.',
    colors: ['#eef4f8', '#102b3c', '#356dff', '#28a982'],
  },
] as const;

type Theme = (typeof DIRECTIONS)[number]['id'];

export function FlowDesignMockups() {
  const [theme, setTheme] = useState<Theme>('civic-hologram');
  const {
    state,
    incidents,
    resources,
    auditEntries,
    selectedIncident,
    selectedDecision,
    selectedIncidentId,
    setSelectedIncidentId,
    isConnected,
    lastUpdatedAt,
  } = useDashboardData(1500);
  const direction = DIRECTIONS.find((item) => item.id === theme) ?? DIRECTIONS[0];

  return <main className="flow-mockups-page" data-theme={theme}>
    <header className="flow-mockups-header">
      <div><span className="flow-mockups-kicker">J E V C I T Y · DESIGN STUDIES</span><h1>Choose the visual language</h1><p>Compare nine treatments of the same live decision flow. Each keeps the incident evidence and controls identical.</p></div>
      <a href="/dashboard?mode=presenter">Return to Decision Flow</a>
    </header>
    <nav className="flow-mockup-choices" aria-label="Choose a dashboard style">
      {DIRECTIONS.map((item, index) => <button key={item.id} type="button" className={theme === item.id ? 'selected' : ''} aria-pressed={theme === item.id} onClick={() => setTheme(item.id)}>
        <span className="flow-mockup-index">0{index + 1}</span><strong>{item.name}</strong><small>{item.descriptor}</small><span className="flow-mockup-swatches" aria-hidden="true">{item.colors.map((color) => <i key={color} style={{ backgroundColor: color }} />)}</span>
      </button>)}
    </nav>
    <div className="flow-mockup-caption"><div><strong>{direction.name}</strong><span>{direction.summary}</span></div><span className="flow-mockup-live"><i />Live preview</span></div>
    <DecisionFlow
      state={state}
      incidents={incidents}
      resources={resources}
      auditEntries={auditEntries}
      selectedIncident={selectedIncident}
      selectedDecision={selectedDecision}
      selectedIncidentId={selectedIncidentId}
      setSelectedIncidentId={setSelectedIncidentId}
      isConnected={isConnected}
      lastUpdatedAt={lastUpdatedAt}
      onModeChange={(mode) => { window.location.href = mode === 'operations' ? '/dashboard?mode=operations' : '/dashboard?mode=presenter'; }}
      onOpenNavigation={() => { window.location.href = '/dashboard?mode=presenter'; }}
      theme={theme}
    />
  </main>;
}
