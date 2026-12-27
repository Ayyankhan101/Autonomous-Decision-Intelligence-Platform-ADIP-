/** Page ids. `operations`, `cityops`, `flow` and `audit` are also styling hooks (`data-active-tab`). */
export type DashboardTab =
  | 'dashboard'
  | 'operations'
  | 'cityops'
  | 'flow'
  | 'history'
  | 'audit'
  | 'settings';

const TABS: readonly DashboardTab[] = ['dashboard', 'operations', 'cityops', 'flow', 'history', 'audit', 'settings'];

/** One question per page. The header shows it, so an operator knows what the page is for. */
export const PAGES: Record<DashboardTab, { name: string; hint: string; question: string }> = {
  dashboard: { name: 'Dashboard', hint: 'City at a glance', question: 'What is happening across the city right now?' },
  operations: { name: 'City Operations', hint: 'Map and incidents', question: 'What is happening at each place, and what needs to be done?' },
  cityops: { name: '3D City View', hint: 'City in 3D', question: 'Where are incidents and units in the city?' },
  flow: { name: 'Presenter', hint: 'Step-by-step story', question: 'How does one report become a decision and a response?' },
  history: { name: 'Decision History', hint: 'Records and timeline', question: 'What was decided, by whom, and how did it end?' },
  audit: { name: 'Trust & Audit', hint: 'Explain and verify', question: 'Can each decision be explained and checked?' },
  settings: { name: 'Settings', hint: 'Setup and diagnostics', question: 'How are the policy, the simulation and the AI models set up?' },
};

/** `?view=` names a page. The older `?mode=presenter` and `?mode=operations` links still work. */
export function readTab(search: string): DashboardTab {
  const params = new URLSearchParams(search);
  const view = params.get('view');
  if (view && (TABS as readonly string[]).includes(view)) return view as DashboardTab;
  const mode = params.get('mode');
  if (mode === 'presenter') return 'flow';
  if (mode === 'operations') return 'operations';
  return 'dashboard';
}

/** What a page shows inside itself: `tab` a section, `record` one stored decision, `case` one incident. */
export const PAGE_PARAMS = ['tab', 'record', 'case'] as const;
export type PageParam = (typeof PAGE_PARAMS)[number];

/** The same page with other parameters. `null` removes one. */
export function paramUrl(href: string, changes: Partial<Record<PageParam, string | null>>): string {
  const url = new URL(href);
  for (const [name, value] of Object.entries(changes)) {
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  return url.pathname + url.search + url.hash;
}

export function tabUrl(href: string, tab: DashboardTab): string {
  const url = new URL(href);
  for (const name of ['mode', ...PAGE_PARAMS]) url.searchParams.delete(name);
  url.searchParams.set('view', tab);
  return url.pathname + url.search + url.hash;
}
