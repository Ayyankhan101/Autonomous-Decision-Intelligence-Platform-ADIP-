// Functional browser check of the built dashboard served by the JevCity API.
//
//   BASE   API/dashboard origin            (default http://127.0.0.1:8200)
//   OUT    where screenshots/results go    (default <os tmp>/jevcity-e2e)
//
// WARNING: this resets and drives the running simulation and writes an audit entry
// (a human override). Point it at a throwaway server, e.g.
//   JEVCITY_AUDIT_PATH=/tmp/e2e-audit.db uv run uvicorn jevcity.api.app:app --port 8200
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8200';
const OUT = process.env.OUT ?? path.join(os.tmpdir(), 'jevcity-e2e');
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const api = async (route, init) => {
  const r = await fetch(BASE + route, init);
  return { status: r.status, body: await r.json().catch(() => null) };
};
const post = (route, body) =>
  api(route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
const navigate = async (label) => {
  await page.getByRole('button', {name: 'Open navigation'}).click();
  await page.getByRole('navigation', {name: 'Main navigation'}).getByRole('button', { name: label, exact: true }).click();
};

// --- seed the backend: a running simulation, a HOLD, and enough same-zone incidents to cluster
await post('/api/simulation/reset', { session_seed: 1, scenario_seed: 1 });
const start = await post('/api/simulation/start', { session_seed: 1, scenario_seed: 1 });
console.log('start ->', start.status);
await post('/api/simulation/bad-data', { mode: 'adversarial_notes' });
await post('/api/simulation/second-emergency', { incident_type: 'fire', zone: 'north' });
for (let i = 0; i < 8; i++) {
  await post('/api/simulation/incident', { incident_type: 'accident', zone: 'east', severity: 'moderate', multi_report: false });
}

const holdIncidents = async () => {
  const d = (await api('/api/decisions')).body?.decisions ?? [];
  const latest = new Map();
  for (const x of d) latest.set(x.incident_id, x); // append-ordered: the last record per incident is current
  return [...latest.values()].filter((x) => x.state === 'HOLD_FOR_HUMAN' || x.state === 'CONTENTION_ESCALATION');
};
let holds = [];
for (let i = 0; i < 40 && holds.length === 0; i++) {
  holds = await holdIncidents();
  if (holds.length === 0) await new Promise((r) => setTimeout(r, 1500));
}
check('backend produced a HOLD/ESCALATION decision', holds.length > 0, holds.map((h) => `${h.incident_id}:${h.state}`).join(','));
const target = holds[0];

const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
const consoleErrors = [];
const statuses = new Map();
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
page.on('response', (r) => {
  if (r.url().includes('/api/')) statuses.set(r.status(), (statuses.get(r.status()) ?? 0) + 1);
});

await page.goto(BASE + '/', { waitUntil: 'networkidle' });
await page.getByRole('link', { name: /Launch Command Center/i }).first().waitFor({ timeout: 15000 });
check('landing page loads with Command Center launch link', true);
await page.getByRole('link', { name: /Launch Command Center/i }).first().click();
await page.locator('[data-active-tab="command"] [data-testid="dispatch-scene"] canvas').waitFor();
check('Landing page opens Dispatch with 3D by default', true);
await page.getByRole('button', { name: '2D map' }).click();
await page.locator('.leaflet-container').waitFor();
check('Dispatch switches to the 2D map', true);
const guide = page.getByTestId('dashboard-guide');
await guide.getByRole('button', {name: 'Open dashboard guide'}).click();
check('dashboard guide opens at step one', (await guide.innerText()).includes('Step 1 of 6'));
await guide.getByRole('button', {name: 'Next guide step'}).click();
check('guide advances', (await guide.innerText()).includes('Step 2 of 6'));
await guide.getByRole('button', {name: 'Guide back'}).click();
check('guide back works', (await guide.innerText()).includes('Step 1 of 6'));
await guide.getByRole('button', {name: 'Show me where'}).click();
await page.locator('[data-active-tab="command"]').waitFor();
check('guide opens the real Operations tab', true);
await guide.getByRole('button', {name: 'Hide guide'}).click();
await guide.getByRole('button', {name: 'Open dashboard guide'}).click();
check('guide reopens at first step', (await guide.innerText()).includes('Step 1 of 6'));
await guide.getByRole('button', {name: 'Hide guide'}).click();
await page.getByRole('button', { name: 'Dashboard settings' }).click();
await page.getByTestId('mode-presenter').click();
await page.locator('[data-active-tab="flow"]').waitFor();
check('Settings opens Presenter', (await page.getByTestId('mode-presenter').getAttribute('aria-pressed')) === 'true');
check('Presenter is explicitly read-only', (await page.locator('.flow-brand').innerText()).toLowerCase().includes('read only'));
check('incident provenance separates simulation from external feed mode', (await page.getByTestId('flow-data-mode').innerText()).includes('SIMULATION'));
await page.getByTestId('mode-operations').click();
await page.locator('[data-active-tab="command"]').waitFor();
check('Operations mode opens the operator workspace', (await page.getByTestId('mode-operations').getAttribute('aria-pressed')) === 'true');
check('Operations mode is preserved in the dashboard URL', new URL(page.url()).searchParams.get('mode') === 'operations');
await page.reload({ waitUntil: 'networkidle' });
await page.locator('[data-active-tab="command"]').waitFor();
check('Operations mode survives a page reload', (await page.getByTestId('mode-operations').getAttribute('aria-pressed')) === 'true');
check('Operations replaces the sidebar with one top navigation bar', await page.locator('.app-sidebar').count() === 0 && await page.locator('.operations-header .ops-nav').count() === 1);
await navigate('Presenter');
await page.locator('[data-active-tab="flow"]').waitFor();
await page.goBack();
await page.locator('[data-active-tab="command"]').waitFor();
check('Back restores Dispatch', true);
await page.goForward();
await page.reload({ waitUntil: 'networkidle' });
await page.locator('[data-active-tab="flow"]').waitFor();
check('Menu Presenter link survives reload', new URL(page.url()).searchParams.get('mode') === 'presenter');
await page.getByTestId('flow-stage-panel').getByRole('heading', { name: 'Detected' }).waitFor();
check('Decision Flow starts at the detected stage', true);
await page.getByRole('button', { name: 'Next stage' }).click();
check('Next stage advances the walkthrough', (await page.getByTestId('flow-stage-panel').getByRole('heading').innerText()) === 'Validated');
await page.getByRole('button', { name: 'Previous' }).click();
check('Previous returns to the prior stage', (await page.getByTestId('flow-stage-panel').getByRole('heading').innerText()) === 'Detected');
await page.waitForFunction(() => {
  const panel = document.querySelector('[data-testid="flow-stage-panel"]');
  return panel && getComputedStyle(panel).opacity === '1';
});
await page.screenshot({ path: `${OUT}/01-decision-flow.png` });
await page.emulateMedia({ reducedMotion: 'reduce' });
const reducedMotion = await page.getByTestId('flow-stage-panel').evaluate(element => {
  const style = getComputedStyle(element);
  return matchMedia('(prefers-reduced-motion: reduce)').matches
    && parseFloat(style.animationDuration) < 0.001 && parseFloat(style.transitionDuration) < 0.001;
});
check('Decision Flow suppresses transition and animation under reduced motion', reducedMotion);
await page.emulateMedia({ reducedMotion: 'no-preference' });
check('no UNREACHABLE banner on load', (await page.getByText(/UNREACHABLE/i).count()) === 0);
const deepLinkResponse = await page.goto(`${BASE}/dashboard?mode=presenter&map=2d`, { waitUntil: 'networkidle' });
await page.getByRole('button', { name: 'Decision Flow' }).waitFor({ timeout: 15000 });
check('Presenter deep link serves Decision Flow', deepLinkResponse?.ok() === true);

// --- City Ops
await page.getByTestId('mode-operations').click();
await page.locator('[data-active-tab="command"]').waitFor();
await navigate('City Operations');
await page.getByTestId('ops-mode-pill').waitFor({ timeout: 20000 });
const pill = (await page.getByTestId('ops-mode-pill').innerText()).trim();
check('City Ops loads with LIVE pill', /LIVE/.test(pill), pill);
await page.locator('canvas').first().waitFor();
await page.waitForTimeout(2500);
await page.screenshot({ path: `${OUT}/02-cityops.png` });

const canvas = page.locator('canvas').first();
const shot = async () => (await canvas.screenshot()).toString('base64');
const box = await canvas.boundingBox();
const clusterButtons = page.getByRole('button', { name: /incidents ▸/ });

// wheel zoom must reach the store: clustering (zoom < 40) is driven by store state, so
// wheeling out has to make cluster markers appear, and wheeling back in has to remove them
await page.getByTestId('ops-reset-view').click();
await page.waitForTimeout(1500);
check('no incident clusters at the default zoom', (await clusterButtons.count()) === 0);
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
let clustered = false;
for (let i = 0; i < 14 && !clustered; i++) {
  await page.mouse.wheel(0, 500);
  await page.waitForTimeout(900);
  clustered = (await clusterButtons.count()) > 0;
}
check('wheel zoom-out publishes to the store: cluster markers appear', clustered);
await page.screenshot({ path: `${OUT}/03-clustered.png` });
let unclustered = false;
for (let i = 0; i < 14 && !unclustered; i++) {
  await page.mouse.wheel(0, -500);
  await page.waitForTimeout(900);
  unclustered = (await clusterButtons.count()) === 0;
}
check('wheel zoom-in publishes to the store: cluster markers disappear', unclustered);

// buttons still agree with wherever the wheel left the camera
await page.getByTestId('ops-reset-view').click();
await page.waitForTimeout(1500);
const before = await shot();
await page.getByTestId('ops-zoom-in').click();
await page.waitForTimeout(1500);
const afterIn = await shot();
check('zoom + changes the 3D view', before !== afterIn);
await page.getByTestId('ops-zoom-out').click();
await page.waitForTimeout(1500);
await page.getByTestId('ops-zoom-out').click();
await page.waitForTimeout(1500);
const afterOut = await shot();
check('zoom - changes the 3D view again', afterOut !== afterIn);
await page.getByTestId('ops-reset-view').click();
await page.waitForTimeout(1500);

// --- override from City Ops
await page.getByTestId('ops-bell').click();
const popover = page.getByTestId('ops-bell-popover');
await popover.waitFor();
const alertBtn = popover.getByRole('button').filter({ hasText: target.incident_id });
check('guardrail bell lists the HOLD incident', (await alertBtn.count()) > 0, target.incident_id);
await alertBtn.first().click();
await page.getByTestId('insp-override').waitFor({ timeout: 8000 });
await page.screenshot({ path: `${OUT}/04-inspector.png` });
await page.getByTestId('insp-override').click();
await page.getByText('Apply Human Override').waitFor({ timeout: 8000 });
check('Override from City Ops opens the global modal', true);

await page.getByPlaceholder('e.g. op-commander-01').fill('op-e2e-01');
await page.locator('select').filter({ hasText: 'OVERRIDE AUTOMATION HOLD' }).first().selectOption('OVERRIDE_AUTOMATION_HOLD');
await page.locator('select').filter({ hasText: 'Policy gap' }).selectOption('EXTERNAL_CONTEXT');
await page.waitForTimeout(1200); // impact preview
await page.locator('textarea').fill('E2E: on-scene report confirms the hold can be released.');
const ctx = page.locator('select').filter({ hasText: 'Select the external context' });
if (await ctx.count()) {
  const opts = await ctx.locator('option').evaluateAll((os_) => os_.map((o) => o.value).filter(Boolean));
  await ctx.selectOption(opts[0]);
}
for (const cb of await page.locator('input[type=checkbox]').all()) await cb.check();
await page.screenshot({ path: `${OUT}/05-override-modal.png` });
await page.getByRole('button', { name: /Authorize & Sign Override/ }).click();
await page.getByText('Apply Human Override').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
await page.waitForTimeout(2500);

const decs = (await api('/api/decisions')).body.decisions.filter((d) => d.incident_id === target.incident_id);
const last = decs[decs.length - 1];
check('API: latest decision for the incident is OVERRIDE_ACTIVE', last.state === 'OVERRIDE_ACTIVE', decs.map((d) => d.state).join(' -> '));
const nowHolds = (await holdIncidents()).map((h) => h.incident_id);
check('API: incident no longer in HOLD set', !nowHolds.includes(target.incident_id));

await page.getByTestId('ops-bell').click();
const popover2 = page.getByTestId('ops-bell-popover');
await popover2.waitFor();
check(
  'UI: City Ops bell no longer lists the overridden incident',
  (await popover2.getByRole('button').filter({ hasText: target.incident_id }).count()) === 0,
);
await page.screenshot({ path: `${OUT}/06-after-override.png` });
await page.getByTestId('ops-bell').click();

// --- Audit tab
await navigate('Audit & Verification');
await page.getByText('Cryptographic Audit Log').waitFor();
check('Audit tab renders', true);
check('Audit tab has no duplicate "Hash Chain" panel', (await page.getByText('Hash Chain').count()) === 0);
await page.getByRole('button', { name: /Verify chain/ }).click();
await page.getByText(/CHAIN INTACT/).waitFor({ timeout: 8000 });
check('Verify chain reports CHAIN INTACT', true);
await page.screenshot({ path: `${OUT}/07-audit.png` });

// --- What-If: close_road hidden
await navigate('What-If Simulator');
await page.waitForTimeout(800);
check('What-If hides close_road', (await page.locator('option[value="close_road"]').count()) === 0);

// --- back to Command
await navigate('Operations');
await page.waitForTimeout(1500);
check('operator queue is labeled for open incidents', await page.getByText('Open incidents', { exact: true }).count() === 1);
await page.locator('.context-feed-details summary').click();
check('global feeds are clearly marked as unlinked context', (await page.locator('.context-feed-note').innerText()).includes('does not link'));
await page.locator('.context-feed-details summary').click();
await page.screenshot({ path: `${OUT}/08-operations.png` });

// Operations views share the polled snapshot and the incident selection.
const opsNav = page.getByRole('navigation', { name: 'Operations views' });
const switchView = name => opsNav.getByRole('button', { name, exact: true }).click();
const queue = page.locator('.context-incident');
const layout = await page.evaluate(() => {
  const rect = selector => document.querySelector(selector).getBoundingClientRect();
  const list = rect('.context-sidebar');
  const map = rect('.map-panel');
  const detail = rect('.inspector-context');
  return Math.abs(list.right - map.left) < 2 && Math.abs(map.top - list.top) < 2 &&
    Math.abs(map.bottom - detail.top) < 2 && Math.abs(map.left - detail.left) < 2;
});
check('desktop queue and map meet edge to edge with details below', layout);
const incidentSearch = page.getByRole('searchbox', { name: 'Search incidents' });
await incidentSearch.fill('no-such-incident');
check('incident search handles no matches', await queue.count() === 0 && await page.getByText('No matching open incidents.').isVisible());
await incidentSearch.clear();
await queue.first().click();
const selected = await page.locator('.selected-incident-title strong').innerText();
await switchView('Incidents');
await page.getByRole('button', {name: 'View incident ' + selected, exact: true}).click();
const responseDialog = page.getByRole('dialog', {name: 'Incident details'});
check('incident register shows the matching response', (await responseDialog.innerText()).includes(selected));
await page.keyboard.press('Escape');
check('incident details dismiss with Escape', !(await responseDialog.isVisible()));
await switchView('Fleet');
const fleetSearch = page.getByRole('searchbox', { name: 'Search fleet' });
const units = page.locator('.ops-roster tbody tr');
const unitId = await units.first().locator('td').first().innerText();
await fleetSearch.fill(unitId);
check('fleet search finds a reported unit', await units.count() > 0 && (await units.first().innerText()).includes(unitId));
await fleetSearch.clear();
await page.locator('.ops-roster').getByRole('button', { name: /available/i }).click();
check('fleet filter excludes nonavailable units', await page.locator('.unit-status:not([data-status="available"])').count() === 0);
await page.locator('.ops-roster').getByRole('button', { name: /^all /i }).click();
const assignment = page.locator('.ops-roster .decision-select-button').first();
const assignedId = await assignment.innerText();
await assignment.click();
check('assigned unit opens the matching Dispatch incident', await page.locator('.selected-incident-title strong').innerText() === assignedId);
await queue.first().click();
await switchView('Performance');
check('performance shows all five zones', await page.locator('.zone-chart li').count() === 5);
await page.getByRole('button', {name: 'By type', exact: true}).click();
check('performance regroups the same open incidents by type', await page.locator('.zone-chart li').count() === 4);
await switchView('Dispatch');
check('dispatch preserves selection across views', await page.locator('.selected-incident-title strong').innerText() === selected);
await page.setViewportSize({ width: 390, height: 844 });
for (const view of ['Incidents', 'Fleet', 'Performance', 'Dispatch']) {
  await switchView(view);
  check(view + ' fits the mobile viewport', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

// --- mobile flow layout and sidebar navigation
await page.setViewportSize({ width: 390, height: 844 });
await page.getByRole('button', { name: 'Dashboard settings' }).click();
await page.getByTestId('mode-presenter').click();
await page.locator('[data-active-tab="flow"]').waitFor();
await page.getByRole('button', { name: 'Open navigation' }).click();
await page.getByRole('button', { name: 'Decision Flow' }).waitFor();
await page.getByRole('button', { name: 'Decision Flow' }).click();
await page.locator('.app-sidebar.mobile-open').waitFor({ state: 'detached' });
await page.getByTestId('flow-stage-panel').waitFor();
const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
check('mobile Decision Flow has no horizontal overflow', !mobileOverflow);

// --- compare nine visual directions on the same live data
await page.goto(`${BASE}/dashboard?mockups=1`, { waitUntil: 'networkidle' });
await page.getByRole('heading', { name: 'Choose the visual language' }).waitFor();
check('design mockup comparison page loads', true);
check('all nine design directions are selectable', await page.locator('.flow-mockup-choices button').count() === 9);
check('mockup page opens on Civic Hologram', await page.locator('.flow-mockups-page').getAttribute('data-theme') === 'civic-hologram');
for (const [name, theme, background] of [
  ['Research Lab', 'research-lab', 'rgb(241, 241, 233)'],
  ['Civic Operations', 'civic-operations', 'rgb(7, 20, 33)'],
  ['Editorial Briefing', 'editorial-briefing', 'rgb(246, 243, 236)'],
  ['Signal Spine', 'signal-spine', 'rgb(5, 11, 18)'],
  ['Civic Hologram', 'civic-hologram', 'rgb(9, 19, 28)'],
  ['Atlas Hologram', 'atlas-hologram', 'rgb(7, 25, 35)'],
  ['Aurora Route', 'aurora-route', 'rgb(11, 16, 32)'],
  ['Daylight Dispatch', 'daylight-dispatch', 'rgb(234, 243, 241)'],
  ['Trust Graph', 'trust-graph', 'rgb(238, 244, 248)'],
]) {
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await page.waitForFunction(({ theme, background }) => {
    const page = document.querySelector(`.flow-mockups-page[data-theme="${theme}"]`);
    return page && getComputedStyle(page).backgroundColor === background;
  }, { theme, background });
  check(`${name} theme switches on the live flow`, (await page.locator('.flow-mockup-caption strong').innerText()) === name);
  await page.setViewportSize({ width: 390, height: 844 });
  const mockupOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  check(`${name} mockup fits mobile width`, !mockupOverflow);
  await page.setViewportSize({ width: 1500, height: 950 });
}

check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | '));
check('no HTTP 429 during run', !statuses.has(429), JSON.stringify([...statuses]));
check('no 5xx during run', ![...statuses.keys()].some((s) => s >= 500), JSON.stringify([...statuses]));

await browser.close();
const failed = results.filter((r) => !r.ok);
fs.writeFileSync(`${OUT}/functional.json`, JSON.stringify(results, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} passed   (artifacts: ${OUT})`);
process.exit(failed.length ? 1 : 0);
