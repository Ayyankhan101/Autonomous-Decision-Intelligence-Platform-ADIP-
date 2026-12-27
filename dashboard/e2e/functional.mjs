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
const page = await browser.newPage({ viewport: { width: 1500, height: 950 }, colorScheme: 'dark' });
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
await page.getByRole('link', { name: /Open the Dashboard/i }).first().click();
await page.locator('.nav-item.active').filter({ hasText: 'Dashboard' }).waitFor({ timeout: 15000 });
check('landing page opens the Dashboard', true);
const nav = async (name) => {
  await page.locator('.app-sidebar').getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await page.waitForTimeout(300);
};
await page.locator('.attention').getByText(target.incident_id).waitFor({ timeout: 10000 });
check('the Dashboard lists the case that waits for a person', true, target.incident_id);
await page.screenshot({ path: `${OUT}/01-command.png` });
check('no UNREACHABLE banner on load', (await page.getByText(/UNREACHABLE/i).count()) === 0);
check('the Dashboard shows five key figures', (await page.locator('.facts button').count()) === 5);
check('the sidebar has seven pages and no What-if', (await page.locator('.nav-item').count()) === 7 && (await page.getByText(/what-if/i).count()) === 0);

// Both main pages are one-screen views at the common laptop size: no page scroll in any direction.
const overflow = () =>
  page.evaluate(() => {
    const { scrollWidth, scrollHeight } = document.documentElement;
    return Math.max(scrollWidth - innerWidth, scrollHeight - innerHeight);
  });
await page.setViewportSize({ width: 1366, height: 768 });
await page.waitForTimeout(700);
const overflowDashboard = await overflow();
check('the Dashboard fits 1366x768 without a page scroll', overflowDashboard <= 0, `${overflowDashboard}px over`);

// --- City Operations and incident selection
await nav('City Operations');
await page.locator('.leaflet-container').waitFor({ timeout: 10000 });
check('City Operations opens the interactive map and incident queue', (await page.locator('.queue button').count()) > 0);
check('City Operations shows compact city status', (await page.locator('.command-signal').count()) === 1);
await page.waitForTimeout(700);
const overflowPx = await overflow();
check('City Operations fits 1366x768 without a page scroll', overflowPx <= 0, `${overflowPx}px over`);
await page.getByRole('button', { name: '3D City', exact: true }).click();
await page.waitForTimeout(1500);
const overflow3d = await overflow();
check('the 3D view fits 1366x768 without a page scroll', overflow3d <= 0, `${overflow3d}px over`);
check('the frame around the 3D view is dark', (await page.locator('.ops-view-shell.dark').count()) === 1);
await page.getByRole('button', { name: 'Use light mode' }).click();
check('light mode reaches the page and the 3D frame', (await page.locator('html[data-theme=light]').count()) === 1 && (await page.locator('.ops-view-shell.dark').count()) === 0);
await page.getByRole('button', { name: 'Use dark mode' }).click();
await page.getByRole('button', { name: '2D Map', exact: true }).click();
await page.waitForTimeout(800);
await page.setViewportSize({ width: 1500, height: 950 });
await page.waitForTimeout(500);
const row = (id) => page.locator('.queue button').filter({ hasText: id });

// Search narrows the list, and one click removes the filters again.
await page.getByRole('button', { name: /^Filters/ }).click();
await page.getByRole('searchbox', { name: 'Search' }).fill(target.incident_id);
await page.waitForTimeout(300);
check('search narrows the list to one incident', (await page.locator('.queue button').count()) === 1);
await page.getByRole('searchbox', { name: 'Search' }).fill('');

await row(target.incident_id).first().click();
const now = page.getByRole('region', { name: 'What happens now' });
await now.waitFor();
check('an open case says what happens now', (await now.locator('h3').innerText()).length > 0, await now.locator('h3').innerText());
if (target.state === 'HOLD_FOR_HUMAN') {
  check(
    'a held case uses the agreed hold sentence',
    (await now.getByText('Automatic dispatch is on hold because this report requires verification.').count()) === 1,
  );
}
// The first section is "The report" for one report and "The reports" for several.
for (const name of ['The report', 'Why this recommendation', 'Full technical record']) {
  check(`the case has the section "${name}"`, (await page.locator('.side details.more > summary').filter({ hasText: name }).count()) === 1);
}
const primaryBox = await now.getByRole('button').first().boundingBox();
check('the main action is on screen', !!primaryBox && primaryBox.y + primaryBox.height <= 768);

// The Approve button opens the override dialog with the action it names already chosen.
const approve = now.getByRole('button', { name: 'Approve and send a unit' });
if (await approve.count()) {
  await approve.click();
  const modal = page.getByRole('dialog', { name: 'Sign your decision' });
  await modal.waitFor();
  check('Approve opens the override dialog with "assign resources" chosen', (await modal.locator('select').first().inputValue()) === 'ASSIGN_RESOURCES');
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });
}
await page.getByRole('button', { name: 'All incidents' }).press('Enter');
await page.waitForTimeout(300);
check(
  'going back to the list returns keyboard focus to the same incident',
  await row(target.incident_id).first().evaluate((element) => element === document.activeElement),
);

// Reporting opens the new case, so the reporter sees what was decided.
await page.getByRole('button', { name: 'Report incident' }).click();
const reportDialog = page.getByRole('dialog', { name: 'Report an incident' });
await reportDialog.waitFor();
await reportDialog.getByRole('button', { name: 'Send report' }).click();
await reportDialog.waitFor({ state: 'hidden', timeout: 10000 });
const toast = page.getByRole('status').filter({ hasText: /Report sent/ });
await toast.waitFor({ timeout: 10000 });
const reportedId = (await toast.innerText()).match(/inc-\d+/)?.[0];
await page.locator('.side .title-row').filter({ hasText: reportedId }).waitFor({ timeout: 10000 });
check('sending a report opens the new case', true, reportedId);
await page.getByRole('button', { name: 'All incidents' }).click();

// --- City Ops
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

// the wheel must move the camera, in and out
await page.getByTestId('ops-reset-view').click();
await page.waitForTimeout(1500);
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
const unzoomed = await shot();
for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 500);
await page.waitForTimeout(1500);
const zoomedOut = await shot();
check('the wheel zooms the 3D view out', zoomedOut !== unzoomed);
for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -500);
await page.waitForTimeout(1500);
check('the wheel zooms the 3D view in', (await shot()) !== zoomedOut);
await page.screenshot({ path: `${OUT}/03-zoomed.png` });

// markers are HTML overlays: wheeling while the cursor rests on one must still zoom the camera
await page.getByTestId('ops-reset-view').click();
await page.waitForTimeout(1500);
const beacon = page.locator('.city-pin').first();
await beacon.waitFor();
{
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
await page.getByRole('heading', { name: 'Sign your decision' }).waitFor({ timeout: 8000 });
check('Override from City Ops opens the global modal', true);
check('the override modal is a labelled dialog', (await page.getByRole('dialog', { name: 'Sign your decision' }).count()) === 1);
await page.keyboard.press('Escape');
await page.getByRole('dialog', { name: 'Sign your decision' }).waitFor({ state: 'hidden', timeout: 5000 });
check('Escape closes the override modal', true);
await page.getByTestId('insp-override').click();
await page.getByRole('heading', { name: 'Sign your decision' }).waitFor({ timeout: 8000 });

await page.getByLabel('Your operator ID').fill('op-e2e-01');
await page.getByLabel('What do you decide?').selectOption('OVERRIDE_AUTOMATION_HOLD');
await page.getByLabel('Which rule do you overrule?').selectOption('EXTERNAL_CONTEXT');
await page.waitForTimeout(1200); // impact preview
await page.locator('textarea:visible').fill('E2E: on-scene report confirms the hold can be released.');
const ctx = page.getByLabel('Where does your information come from?');
if (await ctx.count()) {
  const opts = await ctx.locator('option').evaluateAll((os_) => os_.map((o) => o.value).filter(Boolean));
  await ctx.selectOption(opts[0]);
}
const overrideForm = page.getByRole('dialog', { name: 'Sign your decision' });
for (const cb of await overrideForm.locator('input[type=checkbox]:visible').all()) await cb.check();
await page.screenshot({ path: `${OUT}/05-override-modal.png` });
await page.getByRole('button', { name: 'Sign decision' }).click();
await page.getByRole('heading', { name: 'Sign your decision' }).waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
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

// --- Decision History, and Trust & Audit (history.mjs and trust.mjs check them in detail)
await nav('Decision History');
await page.getByRole('row').filter({ hasText: target.incident_id }).first().waitFor();
check('Decision History lists the decisions of this run', true);
await nav('Trust & Audit');
await page.getByRole('heading', { name: 'What protects a decision' }).waitFor();
check('Trust & Audit opens its overview', true);
const trustTab = (name) => page.getByRole('navigation', { name: 'Trust and Audit sections' }).getByRole('button', { name }).click();
await trustTab('Fairness');
await page.getByText('Not enough data to compare zones.').waitFor();
check('the fairness page gives no verdict on a small sample', true);
await trustTab('Audit chain');
await page.getByRole('button', { name: 'Verify all records' }).click();
await page.locator('.verify').getByText(/All \d+ records match/).waitFor({ timeout: 8000 });
check('Verify all records reports an intact chain', true);
await page.screenshot({ path: `${OUT}/07-audit.png` });

// --- the header menu must not float over later dialogs: Escape or a click outside closes it
await nav('City Operations');
const openMenus = () => page.locator('details.header-runtime-details[open]').count();
await page.locator('.header-runtime-details > summary').click();
check('the AI Capabilities menu opens', (await openMenus()) === 1);
await page.keyboard.press('Escape');
check('Escape closes the AI Capabilities menu', (await openMenus()) === 0);
await page.locator('.header-runtime-details > summary').click();
// Its left edge: the open menu covers the middle of this text.
await page.locator('.command-signal').click({ position: { x: 4, y: 4 } });
check('a click outside closes the AI Capabilities menu', (await openMenus()) === 0);

// --- Settings holds the simulation controls, and the browser's Back button returns to the last page
await nav('Settings');
await page.getByRole('heading', { name: 'Policy position' }).waitFor();
check('Settings shows the travel, policy and feed controls', (await page.locator('.settings .panel-h h2').count()) >= 3);
const diagnostics = page.locator('.panel').filter({ has: page.getByRole('heading', { name: 'System Diagnostics' }) });
await diagnostics.getByText(/Status: (OK|degraded)/).waitFor({ timeout: 15000 });
for (const service of ['Decision backend', 'AI recommendations (Laya)', 'Image analysis', 'Audit log']) await diagnostics.getByText(service, { exact: true }).first().waitFor();
await diagnostics.getByText('Not checked', { exact: true }).waitFor();
await diagnostics.getByRole('button', { name: 'Check the audit log' }).click();
await diagnostics.getByText('Intact', { exact: true }).waitFor({ timeout: 8000 });
check('System Diagnostics in Settings holds the services and a working check of the audit log', true);
await page.goBack();
await page.locator('[data-active-tab="operations"]').waitFor();
check('Back returns to City Operations', true);

// --- back to Dashboard
await nav('Dashboard');
await page.waitForTimeout(1500);
check('the activity list shows the override', (await page.locator('.activity').getByText(target.incident_id).count()) > 0);
await page.screenshot({ path: `${OUT}/08-command-after.png` });

// --- a form or a record that is open must stay on its incident while the snapshot changes
const heldCase = async (incident_type, zone) => {
  const reported = await post('/api/simulation/incident', { incident_type, zone, severity: 'moderate', multi_report: true });
  return reported.body.incident_id;
};
const lastDecision = async (id) => (await api('/api/decisions')).body.decisions.findLast((d) => d.incident_id === id);
const openCase = async (id) => {
  await nav('City Operations');
  const back = page.getByRole('button', { name: 'All incidents' });
  if (await back.count()) await back.click();
  await row(id).first().click({ timeout: 10000 });
  await now.waitFor();
};
const form = page.getByRole('dialog', { name: 'Sign your decision' });
const typedReason = 'E2E: this reason belongs to one incident only.';
const openForm = async (id) => {
  await openCase(id);
  await now.getByRole('button', { name: 'Change decision' }).click();
  await form.waitFor();
  await form.locator('textarea:visible').fill(typedReason);
};
const formState = async (id) => ({
  sameIncident: (await form.innerText()).includes(id),
  reasonKept: (await form.locator('textarea:visible').inputValue()) === typedReason,
  blocked: await form.getByRole('button', { name: 'Sign decision' }).isDisabled(),
});
const allTrue = (state) => Object.values(state).every(Boolean);

const superseded = await heldCase('flood', 'west');
await openForm(superseded);
const newer = await post('/api/overrides', {
  operator_id: 'op-e2e-02',
  decision_id: (await lastDecision(superseded)).decision_id,
  override_type: 'CHANGE_PRIORITY',
  new_priority: 'HIGH',
  reason: 'E2E: a second operator changed the priority.',
  impact_ack: true,
  context_code: 'OTHER',
  break_glass: true,
});
check('a second operator can sign a decision', newer.status === 200, JSON.stringify(newer.body).slice(0, 160));
await form.getByRole('alert').filter({ hasText: 'newer decision' }).waitFor({ timeout: 10000 }).catch(() => {});
const afterNewer = await formState(superseded);
check('an override form is blocked when a newer decision exists', allTrue(afterNewer), JSON.stringify(afterNewer));
await page.keyboard.press('Escape');
await form.waitFor({ state: 'hidden' });

const closing = await heldCase('fire', 'south');
await openForm(closing);
await post(`/api/incidents/${closing}/resolve`, { operator_id: 'op-e2e-02', reason: 'E2E: closed by a second operator.' });
await form.getByRole('alert').filter({ hasText: 'closed while' }).waitFor({ timeout: 10000 }).catch(() => {});
const afterClose = await formState(closing);
check('an override form stays on its incident and is blocked when that closes', allTrue(afterClose), JSON.stringify(afterClose));
await page.screenshot({ path: `${OUT}/09-override-blocked.png` });
await page.keyboard.press('Escape');
await form.waitFor({ state: 'hidden' });
check('the closed case stays open on the page', (await now.locator('h3').innerText()) === 'Closed');

await page.locator('.side summary').filter({ hasText: 'Audit records' }).click();
await page.getByRole('button', { name: 'Open decision record' }).click();
const record = page.locator('main');
await record.getByText('Original report').first().waitFor();
await page.waitForTimeout(4000); // more than two snapshots
check(
  'the decision record of a closed incident stays on that incident',
  new URL(page.url()).searchParams.get('case') === closing && (await record.getByText(closing).count()) > 0,
  page.url(),
);

// A signature that closes the incident is given in the case panel, and the record then shows it.
const dismissed = await heldCase('accident', 'north');
await openCase(dismissed);
await page.locator('.side').getByRole('button', { name: /^Reject/ }).click();
await form.waitFor();
await form.locator('select').first().selectOption('DISMISS_INCIDENT');
await form.getByLabel('Which rule do you overrule?').selectOption('EXTERNAL_CONTEXT');
await form.locator('textarea:visible').fill('E2E: the caller said it was a mistake.');
await page.waitForTimeout(800); // the risk tier arrives from the backend and can ask for more
const reasonCode = form.getByLabel('Where does your information come from?');
if (await reasonCode.count()) await reasonCode.selectOption('OTHER');
for (const box of await form.locator('input[type=checkbox]:visible').all()) await box.check();
let release;
const answer = new Promise((resolve) => (release = resolve));
await page.route('**/api/overrides', async (route) => {
  await answer;
  await route.continue();
});
await form.getByRole('button', { name: 'Sign decision' }).click();
await form.getByText('Saving…').waitFor();
check(
  'the form cannot be closed while a signature is being recorded',
  (await form.getByRole('button', { name: 'Cancel' }).isDisabled()) &&
    (await form.getByRole('button', { name: 'Close this form' }).isDisabled()),
);
release();
await form.waitFor({ state: 'hidden', timeout: 10000 });
await page.unroute('**/api/overrides');
const dismissedNow = (await (await page.request.get(WEB + '/api/dashboard')).json()).incidents.incidents.find((item) => item.incident_id === dismissed);
await page.goto(`${WEB}/dashboard?view=history&case=${dismissed}`);
await page.locator('main').getByText('E2E: the caller said it was a mistake.').first().waitFor();
check('the record of a dismissed incident shows who closed it and why', dismissedNow?.lifecycle === 'resolved', dismissedNow?.lifecycle);

// --- the ten steps and the reports of one case
const steps = page.locator('.side .stages > li');
const openSection = async (name) => {
  const section = page.locator('.side details.more').filter({ has: page.locator('summary', { hasText: name }) }).first();
  if ((await section.getAttribute('open')) === null) await section.locator('summary').first().click();
};
const stepText = async (number) => (await steps.nth(number - 1).innerText()).replace(/\s+/g, ' ');

const reviewed = await heldCase('accident', 'west');
await openCase(reviewed);
await openSection('Progress, step by step');
check('a case shows ten steps', (await steps.count()) === 10);
check('a held case waits at the human review', /^4\.2 Human review Needs attention/.test(await stepText(6)), await stepText(6));
check('no unit is compared before a person approves', /Not started/.test(await stepText(7)), await stepText(7));
const signed = await post('/api/overrides', {
  operator_id: 'op-e2e',
  decision_id: (await lastDecision(reviewed)).decision_id,
  override_type: 'ASSIGN_RESOURCES',
  reason: 'E2E: a person approves the response.',
  impact_ack: true,
  context_code: 'SCENE_REPORT',
  break_glass: true,
});
check('a person can approve the held case', signed.status === 200, JSON.stringify(signed.body).slice(0, 160));
await steps.nth(5).filter({ hasText: 'op-e2e approved a response' }).waitFor({ timeout: 10000 }).catch(() => {});
check('the review step names the person who approved', (await stepText(6)).includes('op-e2e approved a response'), await stepText(6));
check('the policy step still says that policy stopped it', (await stepText(5)).includes('Policy stopped automatic dispatch'), await stepText(5));

// One of three reports has a written note, and two of them disagree.
const disputed = await heldCase('accident', 'central');
const noted = await post('/api/simulation/bad-data', { mode: 'adversarial_notes', target_incident_id: disputed });
check('a third report with a note joins the case', noted.body?.incident_id === disputed, JSON.stringify(noted.body));
await openCase(disputed);
const reports = page.locator('.side .reports > li');
await reports.nth(2).waitFor({ timeout: 10000 }).catch(() => {});
check('every report of the case is shown', (await reports.count()) === 3, String(await reports.count()));
check('the facts that conflict are marked with words', (await reports.locator('.conflict').filter({ hasText: 'The reports disagree' }).count()) > 0);
check('only the report with the note has the note warning', (await reports.filter({ hasText: 'Warning: It has a written note' }).count()) === 1);
await page.screenshot({ path: `${OUT}/10-reports.png` });

const unreadable = (await post('/api/simulation/bad-data', { mode: 'out_of_range' })).body.incident_id;
await openCase(unreadable);
check('a rejected report gets no invented type, place or time', /Unreadable report[\s\S]*time not known/.test(await page.locator('.side .title-row').innerText()));
check('a rejected report has no marker on the map', (await page.locator(`.leaflet-marker-icon [title^="${unreadable}"]`).count()) === 0);
await openSection('Progress, step by step');
check('the steps say that the models did not run', /AI assessment Skipped/.test(await stepText(4)), await stepText(4));

// The reports load on their own. If that fails three times, the page says so and waits for a click.
const errorsBefore = consoleErrors.length;
let asked = 0;
await page.route(/\/api\/incidents\/[^/?]+$/, (route) => {
  asked += 1;
  return route.abort();
});
await openCase(disputed);
const loadError = page.locator('.side').getByText('The reports of this case could not be loaded.');
await loadError.waitFor({ timeout: 10000 }).catch(() => {});
await page.waitForTimeout(5000); // more than two snapshots
check('a load of the reports that fails three times is shown, and is not repeated without a click', (await loadError.count()) === 1 && asked === 3, `${asked} request(s)`);
await page.unroute(/\/api\/incidents\/[^/?]+$/);
await page.locator('.side').getByRole('button', { name: 'Try again' }).click();
await reports.nth(2).waitFor({ timeout: 10000 }).catch(() => {});
check('Try again loads the reports', (await reports.count()) === 3 && (await loadError.count()) === 0);
// The browser logs the request that this test stopped on purpose.
consoleErrors.splice(errorsBefore, consoleErrors.length, ...consoleErrors.slice(errorsBefore).filter((text) => !/ERR_FAILED/.test(text)));

// --- the report form keeps its text while a place is chosen, and gives the focus back
await openCase(superseded);
await page.getByRole('button', { name: 'All incidents' }).click();
const reportButton = page.getByRole('button', { name: 'Report incident' });
await reportButton.click();
await reportDialog.waitFor();
await reportDialog.getByLabel('Note (optional)').fill('E2E: two people outside the shop.');
await reportDialog.getByRole('button', { name: 'Choose on the map' }).click();
await reportDialog.waitFor({ state: 'hidden' });
await page.getByRole('button', { name: 'Cancel placement' }).waitFor();
await page.locator('.leaflet-container').click({ position: { x: 330, y: 250 } });
await reportDialog.waitFor({ timeout: 5000 });
check(
  'choosing a place on the map keeps the text of the report',
  (await reportDialog.getByLabel('Note (optional)').inputValue()) === 'E2E: two people outside the shop.' &&
    (await reportDialog.locator('.picked-point').count()) === 1,
);
await reportDialog.getByRole('button', { name: 'Cancel' }).click();
await reportDialog.waitFor({ state: 'hidden' });
await reportButton.click();
await reportDialog.waitFor();
check('a cancelled report leaves no text behind', (await reportDialog.getByLabel('Note (optional)').inputValue()) === '');
await reportDialog.getByRole('button', { name: 'Cancel' }).click();
await reportDialog.waitFor({ state: 'hidden' });
check('Cancel gives the keyboard focus back to the report button', await reportButton.evaluate((element) => element === document.activeElement));

// Colour is not the only sign of an incident on the map, and the legend explains every letter.
await page.locator('.legend-note summary').click();
const legendLetters = await page.locator('.legend .sign').allInnerTexts();
const markerLetters = await page.locator('.leaflet-marker-icon [title^="inc-"]').allInnerTexts();
check(
  'every incident on the map has a letter that the legend explains',
  markerLetters.length > 0 && markerLetters.every((letter) => legendLetters.includes(letter)),
  `map ${markerLetters.join(' ')} | legend ${legendLetters.join(' ')}`,
);
await page.screenshot({ path: `${OUT}/10-legend.png` });

// --- the ways of a trip. Last, because it starts a new session with vehicles that move.
await post('/api/simulation/reset', { session_seed: 1, scenario_seed: 1 });
await post('/api/simulation/start', { session_seed: 1, scenario_seed: 1 });
await post('/api/simulation/execution', { speed: 1 });
await post('/api/simulation/incident', { incident_type: 'accident', zone: 'south', severity: 'moderate', source_id: 'operator-02' });
const trip = async () =>
  (await api('/api/dashboard?include_execution=true')).body.execution.units.find((unit) => unit.phase === 'travelling' && unit.alternatives?.length);
let unit;
for (let i = 0; i < 40 && !unit; i++) {
  unit = await trip();
  if (!unit) await page.waitForTimeout(500);
}
check('a unit is on its way and had a choice of ways', !!unit, unit?.resource_id);
if (unit) {
  // The stations come from the start points of the simulated units: they exist once the simulation has started.
  await page.goto(WEB + '/dashboard?view=operations');
  const stations = page.locator('.leaflet-marker-icon.map-station');
  await stations.first().waitFor({ timeout: 20000 }).catch(() => {});
  const stationTexts = await stations.allInnerTexts();
  check(
    'the 2D map shows the stations and says that they are simulated',
    stationTexts.length > 0 && stationTexts.every((text) => text.includes('(simulated)')),
    `${stationTexts.length} signs`,
  );
  const layers = page.locator('.map-options');
  await layers.locator('summary').click();
  await layers.getByLabel('Stations').uncheck();
  check('the Layers menu hides the stations', (await stations.count()) === 0);
  await layers.getByLabel('Stations').check();
  check('and shows them again', stationTexts.length > 0 && (await stations.count()) === stationTexts.length);
  await layers.locator('summary').click();
  await page.goto(WEB + '/dashboard?view=cityops');
  await page.getByTestId('city-scene').waitFor({ timeout: 20000 });
  // The label can be under a pin, so the click goes to its button and not to a point of the picture.
  const badge = page.locator(`[data-kind="badge"][data-unit="${unit.resource_id}"] button`);
  await badge.waitFor({ state: 'attached' });
  await badge.dispatchEvent('click');
  const lock = page.getByTestId('city-lock');
  await lock.waitFor();
  check('a click on a vehicle that is on its way locks the camera on it', (await lock.innerText()).includes(unit.resource_id.toUpperCase()));
  // Labels that find no place are in the page too, but hidden.
  const shownWays = () => page.locator('[data-kind="way"]').evaluateAll((all) => all.filter((one) => one.style.visibility === 'visible').map((one) => one.textContent));
  // The camera takes a while to get there where the city is drawn slowly.
  let ways = [];
  for (let i = 0; i < 40 && ways.length !== unit.alternatives.length + 1; i++) {
    await page.waitForTimeout(500);
    ways = await shownWays();
  }
  check('every way has a label on screen', ways.length === unit.alternatives.length + 1 && ways[0].startsWith('Fastest, '), ways.join(' | '));
  check('no other way is faster than the one that the unit takes', unit.alternatives.every((way) => way.duration_s >= unit.duration_s), [unit.duration_s, ...unit.alternatives.map((way) => way.duration_s)].map(Math.round).join(', '));
  check('the map says that the traffic is simulated', /simulated, not real data/.test(await page.getByTestId('city-traffic').innerText()));
  await page.screenshot({ path: `${OUT}/11-ways.png` });
  const panel = page.locator('.city-tools');
  await panel.getByRole('button', { name: 'View', exact: true }).click();
  await panel.getByLabel('Routes').uncheck();
  check('without the routes there are no labels and no colours to explain', (await page.locator('[data-kind="way"]').count()) + (await page.getByTestId('city-traffic').count()) === 0);
  await panel.getByLabel('Routes').check();
  const houses = page.locator('[data-kind="station"]');
  const houseTitles = await houses.evaluateAll((all) => all.map((one) => one.querySelector('button').getAttribute('aria-label')));
  const shownHouses = await houses.evaluateAll((all) => all.filter((one) => one.style.visibility === 'visible').length);
  check('the 3D city has the stations and says that they are simulated', houseTitles.length > 0 && houseTitles.every((text) => text.includes('(simulated)')) && shownHouses > 0, `${houseTitles.length} stations, ${shownHouses} on screen`);
  await panel.getByLabel('Stations').uncheck();
  check('the View panel hides the stations', (await houses.count()) === 0);
  await panel.getByLabel('Stations').check();
  await lock.getByRole('button', { name: 'Unlock' }).click();
  check('Unlock ends the lock', (await lock.count()) === 0);
  await badge.dispatchEvent('click');
  await lock.waitFor();
  await post(`/api/incidents/${unit.incident_id}/resolve`, { operator_id: 'op-e2e', reason: 'E2E: closed while the camera is locked.' });
  await lock.waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
  check('the lock ends with the trip', (await lock.count()) === 0);
}

check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | '));
check('no HTTP 429 during run', !statuses.has(429), JSON.stringify([...statuses]));
check('no 5xx during run', ![...statuses.keys()].some((s) => s >= 500), JSON.stringify([...statuses]));

await browser.close();
const failed = results.filter((r) => !r.ok);
fs.writeFileSync(`${OUT}/functional.json`, JSON.stringify(results, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} passed   (artifacts: ${OUT})`);
process.exit(failed.length ? 1 : 0);
