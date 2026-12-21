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
const WEB = process.env.WEB ?? BASE;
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

const browser = await chromium.launch({ headless: true });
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

await page.goto(WEB + '/', { waitUntil: 'networkidle' });
await page.getByRole('link', { name: /Launch Command Center/i }).first().click();
// Sidebar labels are intentionally compact until the pointer enters the rail.
await page.locator('.app-sidebar').hover();
await page.locator('.nav-item.active').filter({ hasText: 'Command Center' }).waitFor({ timeout: 15000 });
check('landing page opens Command Center', true);
await page.screenshot({ path: `${OUT}/01-command.png` });
check('no UNREACHABLE banner on load', (await page.getByText(/UNREACHABLE/i).count()) === 0);
check('Command Center shows compact city status', await page.locator('.command-signal').count() === 1);

// --- City Operations and incident selection
await page.locator('.app-sidebar').getByRole('button', { name: /Command Center/i }).click();
await page.getByText('City monitoring').waitFor({ timeout: 10000 });
check('City Operations opens the interactive map and incident queue', true);

// The Command Center is a one-screen view at the common laptop size: no vertical page scroll.
await page.setViewportSize({ width: 1366, height: 768 });
await page.waitForTimeout(700);
const overflowPx = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
check('Command Center fits 1366x768 without a page scroll', overflowPx <= 0, `${overflowPx}px over`);
await page.getByRole('button', { name: '3D City' }).click();
await page.waitForTimeout(1500);
const overflow3d = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
check('the 3D view fits 1366x768 without a page scroll', overflow3d <= 0, `${overflow3d}px over`);
check('City Ops is always dark', (await page.locator('.ops-view-shell.dark').count()) === 1);
await page.getByRole('button', { name: '2D Map' }).click();
await page.waitForTimeout(800);
await page.setViewportSize({ width: 1500, height: 950 });
await page.waitForTimeout(500);
const opIncident = page.locator('.hud-panel .cursor-pointer').filter({ hasText: target.incident_id }).first();
await opIncident.click();
await page.getByText('Incident details', { exact: true }).waitFor();
check('selecting an incident shows its simple incident details', true, target.incident_id);
await page.getByText('Advanced Technical Details', { exact: true }).first().waitFor();

// The report modal remains available from the existing controls, with the same API handler.
await page.getByText('Simulation Director', {exact:true}).click();
await page.getByRole('button', { name: /Report Test Incident/i }).click();
await page.getByRole('dialog').getByText('Report Test Incident').waitFor();
await page.getByRole('button', { name: /Submit Report/i }).click();
await page.getByText(/Incident injected:/).waitFor({ timeout: 10000 });
check('incident reporting completes through the existing handler', true);
await page.getByRole('dialog').waitFor({state:'hidden'});
await page.getByText('Simulation Director', {exact:true}).click();

// --- City Ops
await page.locator('.app-sidebar').hover();
await page.getByRole('button',{name:'3D City',exact:true}).click();
await page.getByRole('button',{name:'City tools',exact:true}).click();
await page.getByTestId('ops-view-root').waitFor({ timeout: 20000 });
await page.getByTestId('ops-mode-pill').waitFor({ timeout: 20000 });
const pill = (await page.getByTestId('ops-mode-pill').innerText()).trim();
// Simulated data must never be labelled LIVE: the pill follows the backend's feed mode.
const feedMode = (await (await page.request.get(WEB + '/api/state')).json()).feed_mode;
check(
  `City Ops pill matches the feed mode (${feedMode})`,
  feedMode === 'mock' ? /SIMULATION/.test(pill) && !/LIVE/.test(pill) : /LIVE FEEDS/.test(pill),
  pill,
);
// The top bar is on screen here, so this cannot pass by the bar simply not being drawn.
check(
  'City Ops top bar has no light-theme toggle',
  (await page.getByTestId('ops-topbar').count()) === 1 && (await page.getByTestId('ops-theme-toggle').count()) === 0,
);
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

// markers are HTML overlays: wheeling while the cursor rests on one must still zoom the camera
await page.getByTestId('ops-reset-view').click();
await page.waitForTimeout(1500);
const beacon = page.locator('.city-beacon').first();
if ((await beacon.count()) > 0) {
  const beaconBox = await beacon.boundingBox();
  await page.mouse.move(beaconBox.x + beaconBox.width / 2, beaconBox.y + beaconBox.height / 2);
  const beforeWheel = await shot();
  for (let i = 0; i < 3; i++) {
    await page.mouse.wheel(0, -500);
    await page.waitForTimeout(700);
  }
  check('wheel over a marker still zooms the camera', (await shot()) !== beforeWheel);
}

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
check('the override modal is a labelled dialog', (await page.getByRole('dialog', { name: 'Apply human override' }).count()) === 1);
await page.keyboard.press('Escape');
await page.getByRole('dialog', { name: 'Apply human override' }).waitFor({ state: 'hidden', timeout: 5000 });
check('Escape closes the override modal', true);
await page.getByTestId('insp-override').click();
await page.getByText('Apply Human Override').waitFor({ timeout: 8000 });

await page.getByPlaceholder('e.g. op-commander-01').fill('op-e2e-01');
await page.locator('select').filter({ hasText: 'OVERRIDE AUTOMATION HOLD' }).first().selectOption('OVERRIDE_AUTOMATION_HOLD');
await page.locator('select').filter({ hasText: 'Policy gap' }).selectOption('EXTERNAL_CONTEXT');
await page.waitForTimeout(1200); // impact preview
await page.locator('textarea:visible').fill('E2E: on-scene report confirms the hold can be released.');
const ctx = page.locator('select').filter({ hasText: 'Select the external context' });
if (await ctx.count()) {
  const opts = await ctx.locator('option').evaluateAll((os_) => os_.map((o) => o.value).filter(Boolean));
  await ctx.selectOption(opts[0]);
}
const overrideForm = page.locator('.fixed.inset-0').filter({
  has: page.getByText('Apply Human Override', { exact: true }),
});
for (const cb of await overrideForm.locator('input[type=checkbox]:visible').all()) await cb.check();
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

// --- Trust & Audit
await page.locator('.app-sidebar').hover();
await page.locator('.app-sidebar').getByRole('button', { name: /Decision History/i }).click();
await page.getByText('AI Governance & Assurance').waitFor();
check('Trust & Audit opens its evidence-based governance overview', true);
await page.getByRole('button', { name: /Policy evidence/i }).click();
await page.getByText('Evidence view, not a new rules engine').waitFor();
await page.getByRole('button', { name: /Fairness & bias/i }).click();
await page.getByText('Descriptive operational comparison — not a fairness verdict').waitFor();
check('policy and fairness views disclose their data limits', true);
await page.getByRole('tab', { name: /Audit history/i }).click();
await page.getByText('Cryptographic Audit Log').waitFor();
check('existing Audit History renders inside Trust & Audit', true);
check('Audit History has no duplicate "Hash Chain" panel', (await page.getByText('Hash Chain').count()) === 0);
await page.getByRole('button', { name: /Verify chain/ }).click();
await page.getByText(/CHAIN INTACT/).waitFor({ timeout: 8000 });
check('Verify chain reports CHAIN INTACT', true);
await page.screenshot({ path: `${OUT}/07-audit.png` });

// --- What-If isolated run and disabled backend scenario
await page.locator('.app-sidebar').hover();
await page.locator('.app-sidebar').getByRole('button',{name:'Command Center',exact:true}).click();
// Menus must not float over later dialogs: Escape closes them, "More" also closes on an outside
// click, and the Director survives a map click because "Place incident" needs one while it is open.
const openMenus = (sel) => page.locator(`details${sel}[open]`).count();
await page.locator('.feed-tools summary').click();
check('More menu opens', (await openMenus('.feed-tools')) === 1);
await page.keyboard.press('Escape');
check('Escape closes the More menu', (await openMenus('.feed-tools')) === 0);
await page.locator('.feed-tools summary').click();
await page.locator('.command-signal').click();
check('a click outside closes the More menu', (await openMenus('.feed-tools')) === 0);
await page.locator('details.operations-tools:not(.feed-tools) > summary').click();
await page.locator('.leaflet-container').click({ position: { x: 300, y: 200 } });
check('the Simulation Director stays open after a map click', (await openMenus('.operations-tools:not(.feed-tools)')) === 1);
await page.keyboard.press('Escape');
check('Escape closes the Simulation Director', (await openMenus('.operations-tools')) === 0);
await page.locator('.feed-tools summary').click();
await page.locator('.feed-tools').getByRole('button', { name: /What-if Simulation/i }).click();
await page.waitForTimeout(800);
check('What-if labels the guided stages', (await page.getByText('STAGE 1').count()) > 0 && (await page.getByText('Stage 2 · Run simulation').count()) > 0);
check('unimplemented road-closure scenario remains disabled', await page.locator('.scenario-option.reserved button').isDisabled());
await page.getByRole('button', { name: /Stage 2 · Run simulation/i }).click();
await page.getByText('Simulation results').waitFor({ timeout: 20000 });
await page.getByText('Show simulation safeguards').click();
check('What-if result is returned without claiming performance metrics', (await page.getByText('Response performance').count()) === 1 && (await page.getByText('Not returned').count()) === 1);

// --- back to Dashboard
await page.locator('.app-sidebar').hover();
await page.locator('.app-sidebar').getByRole('button', { name: /Command Center/i }).click();
await page.waitForTimeout(1500);
await page.screenshot({ path: `${OUT}/08-command-after.png` });

check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | '));
check('no HTTP 429 during run', !statuses.has(429), JSON.stringify([...statuses]));
check('no 5xx during run', ![...statuses.keys()].some((s) => s >= 500), JSON.stringify([...statuses]));

await browser.close();
const failed = results.filter((r) => !r.ok);
fs.writeFileSync(`${OUT}/functional.json`, JSON.stringify(results, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} passed   (artifacts: ${OUT})`);
process.exit(failed.length ? 1 : 0);
