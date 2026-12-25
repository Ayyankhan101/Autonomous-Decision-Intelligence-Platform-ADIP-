import { Activity, Ambulance, ShieldAlert, Wifi, WifiOff } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { currentDecisions } from '../lib/decisions';
import type { DecisionRecord, IncidentRecord, Resource, StatePayload } from '../types/api';

interface KpiStripProps {
  state: StatePayload | null;
  incidents: IncidentRecord[];
  decisions: DecisionRecord[];
  resources: Resource[];
  isConnected: boolean;
}

function SummaryCard({ label, value, note, icon: Icon, tone }: { label: string; value: string | number; note: string; icon: LucideIcon; tone: string }) {
  return <article className="summary-card"><span className={`summary-card-icon ${tone}`}><Icon size={17} /></span><div><span>{label}</span><strong>{value}</strong><small>{note}</small></div></article>;
}

export const KpiStrip: React.FC<KpiStripProps> = ({ state, incidents, decisions, resources, isConnected }) => {
  const available = resources.filter((resource) => resource.status === 'available').length;
  const needsReview = currentDecisions(decisions).filter((decision) => decision.state === 'HOLD_FOR_HUMAN' || decision.state === 'CONTENTION_ESCALATION').length;
  return <div className="summary-grid" aria-label="City status summary">
    <SummaryCard label="Active incidents" value={state ? state.open_incident_count : '—'} note={state ? `${incidents.length} in the current incident list` : 'Waiting for city data'} icon={ShieldAlert} tone="rose" />
    <SummaryCard label="Available emergency units" value={state ? available : '—'} note={state ? `of ${resources.length} units in the fleet` : 'Waiting for fleet data'} icon={Ambulance} tone="green" />
    <SummaryCard label="Decisions needing review" value={state ? needsReview : '—'} note={state ? 'Human review or escalation state' : 'Waiting for decision data'} icon={Activity} tone="amber" />
    <SummaryCard label="System status" value={isConnected ? 'Connected' : 'Offline'} note={state ? state.running ? 'Simulation running' : 'Simulation paused' : isConnected ? 'Waiting for first data snapshot' : 'Backend is unavailable'} icon={isConnected ? Wifi : WifiOff} tone={isConnected ? 'green' : 'rose'} />
  </div>;
};
