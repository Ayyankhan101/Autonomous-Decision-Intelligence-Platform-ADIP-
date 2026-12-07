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
] as const;

type Theme = (typeof DIRECTIONS)[number]['id'];

export function FlowDesignMockups() {
  const [theme, setTheme] = useState<Theme>('research-lab');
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
      <div><span className="flow-mockups-kicker">J E V C I T Y · DESIGN STUDIES</span><h1>Choose the visual language</h1><p>Compare three treatments of the same live decision flow. Each keeps the incident evidence and controls identical.</p></div>
      <a href="/dashboard">Return to Decision Flow</a>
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
      onOperations={() => { window.location.href = '/dashboard'; }}
      onOpenNavigation={() => { window.location.href = '/dashboard'; }}
      theme={theme}
    />
  </main>;
}
