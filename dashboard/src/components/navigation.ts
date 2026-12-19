import { Boxes, GitBranch, LayoutDashboard, ListChecks, ShieldCheck } from 'lucide-react';

export type DashboardTab = 'flow' | 'command' | 'whatif' | 'audit' | 'cityops' | 'governance';

export const NAV_ITEMS: { id: DashboardTab; label: string; description: string; icon: typeof LayoutDashboard }[] = [
  { id: 'flow', label: 'Decision Flow', description: 'Incident to outcome', icon: ListChecks },
  { id: 'command', label: 'Operations', description: 'Live controls and incident workspace', icon: LayoutDashboard },
  { id: 'cityops', label: 'City Operations', description: 'Operational city view', icon: Boxes },
  { id: 'whatif', label: 'What-If Simulator', description: 'Scenario planning', icon: GitBranch },
  { id: 'audit', label: 'Audit & Verification', description: 'Decision records', icon: ShieldCheck },
  { id: 'governance', label: 'Governance & Assurance', description: 'Decision evidence and oversight', icon: ShieldCheck },
];
