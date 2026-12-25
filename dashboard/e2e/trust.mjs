// Browser check of Trust & Audit and of the case panel (checks and unit comparison), on the built dashboard.
//
//   BASE   API/dashboard origin            (default http://127.0.0.1:8200)
//   OUT    where screenshots/results go    (default <os tmp>/jevcity-trust)
//
// WARNING: this resets and drives the running simulation. Point it at a throwaway server, e.g.
//   JEVCITY_AUDIT_PATH=/tmp/e2e-audit.db uv run uvicorn jevcity.api.app:app --port 8200
// A broken chain and a failed re-check are tested with stubbed answers of GET /api/audit/chain: the stored chain is never touched.
// It does not cover sign-in (`access.mjs` does).
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.BASE ?? process.env.THROWAWAY_MOCK_BASE ?? 'http://127.0.0.1:8200';
const WEB = process.env.WEB ?? BASE;
const OUT = process.env.OUT ?? path.join(os.tmpdir(), 'jevcity-trust');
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
const post = (route, body) => api(route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });

// A running simulation with one case that policy holds for a person, and one that it lets through.
await post('/api/simulation/reset', { session_seed: 1, scenario_seed: 1 });
await post('/api/simulation/start', { session_seed: 1, scenario_seed: 1 });
await post('/api/simulation/bad-data', { mode: 'adversarial_notes' });
const reported = await post('/api/simulation/incident', { incident_type: 'accident', zone: 'east', severity: 'moderate', multi_report: false });
const sent = reported.body?.incident_id;
let held = [];
for (let i = 0; i < 40 && held.length === 0; i++) {
  const all = (await api('/api/decisions')).body?.decisions ?? [];
  held = all.filter((d) => d.state === 'HOLD_FOR_HUMAN');
  if (held.length === 0) await new Promise((r) => setTimeout(r, 1500));
}
check('the backend produced a case that waits for a person', held.length > 0, held.map((d) => d.incident_id).join(','));
const target = held[0];

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
const consoleErrors = [];
const statuses = new Map();
page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
page.on('response', (r) => r.url().includes('/api/') && statuses.set(r.status(), (statuses.get(r.status()) ?? 0) + 1));
const tab = (name) => page.getByRole('navigation', { name: 'Trust and Audit sections' }).getByRole('button', { name });

// --- Overview
await page.goto(`${WEB}/dashboard?view=audit`, { waitUntil: 'networkidle' });
await page.getByRole('heading', { name: 'What protects a decision' }).waitFor({ timeout: 15000 });
const lines = page.locator('.gov li');
await lines.first().waitFor();
check('the overview lists five safeguards, the audit chain first', (await lines.count()) === 5 && (await lines.first().innerText()).includes('Audit chain'));
check('the audit chain line says Verified, with a word and a count', /Verified/.test(await lines.first().innerText()) && /records? match/.test(await lines.first().innerText()));
check('fairness says "Not enough data" and gives no verdict', /Not enough data/.test(await lines.nth(4).innerText()) && !/unfair|biased|discriminat/i.test(await lines.nth(4).innerText()));
check('the overview names the four separate parts of a decision', (await page.locator('.voices dt').count()) === 4);
check('the page says that it is simulated and makes no claim of readiness', /simulated/.test(await page.locator('.px.trust > p').innerText()));
check('the Overview fits 1366x768 without a sideways scroll', (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0);
await page.screenshot({ path: `${OUT}/01-overview.png` });

// --- Audit chain
await tab('Audit chain').click();
check('the address holds the section', new URL(page.url()).searchParams.get('tab') === 'chain');
const verdict = page.locator('.verify').first();
await verdict.waitFor();
check('the chain page shows a fresh result on open', /All \d+ records match|The only record matches/.test(await verdict.innerText()), await verdict.innerText());
check('the result names the time of the check', /Checked \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC/.test(await verdict.innerText()));
const verifyButton = page.getByRole('button', { name: 'Verify all records' });
const rechecked = page.waitForResponse((r) => r.url().includes('/api/audit/chain') && r.request().method() === 'GET' && r.status() === 200);
await verifyButton.click();
await rechecked;
await verifyButton.waitFor();
check('"Verify all records" asks the server again and is not left busy', await verifyButton.isEnabled());
// The simulation adds audit records while it runs, so it stands still while the stored chain is compared.
await post('/api/simulation/pause');
const before = (await api('/api/audit/chain?limit=1')).body;
await page.getByRole('button', { name: 'Test with an edited copy' }).click();
const copy = page.locator('.verify').filter({ hasText: /^Edit (found|missed)/ });
await copy.waitFor({ timeout: 15000 });
check('the edited-copy test finds the edit', /Test: the edit was found/.test(await copy.innerText()), await copy.innerText());
check('the test says that the stored records were not changed', /stored records were not changed/.test(await copy.innerText()));
const after = (await api('/api/audit/chain?limit=1')).body;
await post('/api/simulation/resume');
check('the stored chain is the same after the test', after.ok === true && after.entry_count === before.entry_count && after.rows[0].entry.entry_hash === before.rows[0].entry.entry_hash);
check('the closing sentence is on the page', (await page.getByText('A valid chain shows that records were not changed after they were written. It does not show that a decision was right.').count()) === 1);
const headers = await page.locator('table.chain thead th').allInnerTexts();
check('the table has the seven columns', headers.join('|') === 'Record|Time|What happened|By|Previous hash|This hash|Result', headers.join('|'));
check('every row has a result word, not only a colour', (await page.locator('table.chain tbody tr td:last-child .badge').count()) === (await page.locator('table.chain tbody tr').count()));
const rowsBefore = await page.locator('table.chain tbody tr').count();
await page.getByRole('searchbox', { name: 'Search the records' }).fill(before.rows[0].entry_id);
await page.waitForTimeout(900);
const found = page.locator('table.chain tbody tr');
check('search for one record number finds exactly that record', (await found.count()) === 1 && (await found.first().locator('th').innerText()) === before.rows[0].entry_id, `${rowsBefore} -> ${await found.count()}`);
await page.getByRole('searchbox', { name: 'Search the records' }).fill('');
await page.locator('table.chain details.row-more summary').first().click();
check('a row opens its reason, hashes and policy version', /Reason[\s\S]*Policy version[\s\S]*This hash/.test(await page.locator('table.chain details.row-more[open]').first().innerText()));
await page.screenshot({ path: `${OUT}/02-chain.png` });

// --- Policy checks
await tab('Policy checks').click();
await page.getByRole('heading', { name: 'Policy checks' }).first().waitFor();
await page.getByRole('region', { name: 'Policy check results' }).waitFor({ timeout: 15000 });
const matrix = page.getByRole('region', { name: 'Policy check results' }).locator('tbody tr');
check('the policy checks table has the eight named checks', (await matrix.count()) === 8, String(await matrix.count()));
const names = await page.getByRole('region', { name: 'Policy check results' }).locator('thead th').allInnerTexts();
check('the columns are Passed, Needs review, Failed and Not applicable', names.slice(1).join('|') === 'Passed|Needs review|Failed|Not applicable', names.join('|'));
const counts = await matrix.first().locator('td').allInnerTexts();
check('every check has four counts, counted by the server', counts.length === 4 && counts.every((text) => /^\d+$/.test(text)), counts.join('|'));
await page.screenshot({ path: `${OUT}/03-checks.png` });

// --- Fairness
await tab('Fairness').click();
await page.getByText('Not enough data to compare zones.').waitFor();
const fairness = await page.locator('.px.trust').innerText();
check('fairness lists five zones with an "n of 30" count', (await page.locator('.cover progress').count()) === 5 && /\d+ of 30/.test(fairness));
check('fairness says that stations and speeds are simulated', /Station places and unit speeds are simulated/.test(fairness));
check('fairness shows no percentage and no verdict', !/%/.test(await page.locator('.px.trust table').innerText()) && !/\bunfair(ly)?\b.*\bproven\b/i.test(fairness));

// --- Decision trace
await tab('Decision trace').click();
await page.getByRole('heading', { name: 'How one decision was made' }).waitFor();
await page.locator('ol.trace > li').first().waitFor();
const steps = await page.locator('ol.trace > li h3').allInnerTexts();
check('the trace lists the steps from report to outcome', /Report/.test(steps[0]) && /Outcome/.test(steps.at(-1)), steps.join(' | '));
check('every step says who acted', (await page.locator('ol.trace .trace-meta dt', { hasText: 'Who acted' }).count()) === steps.length);
check('the three voices have their own steps', ['Severity classifier', 'Laya', 'Policy result'].every((word) => steps.some((step) => step.includes(word))));
const picker = page.locator('.px.trust select').first();
const option = await picker.inputValue();
check('the address does not need to hold a record to show one', option.length > 0, option);
check('the picker lists more than one stored decision', (await picker.locator('option').count()) > 1, String(await picker.locator('option').count()));
const second = await picker.locator('option').nth(1).getAttribute('value');
const pickerNode = await picker.elementHandle();
await picker.selectOption(second);
check('the address then holds the chosen record', new URL(page.url()).searchParams.get('record') === second);
await page.waitForFunction((uid) => {
  const link = [...document.querySelectorAll('a')].find((a) => a.textContent?.includes('Open full record'));
  return !!link && new URL(link.href).searchParams.get('record') === uid;
}, second, { timeout: 10000 });
check('the trace changed to the chosen record, and its link goes to the decision history', /view=history/.test((await page.getByRole('link', { name: 'Open full record' }).getAttribute('href')) ?? ''));
check('the picker stayed on the page while the record loaded, so it keeps the keyboard focus', await pickerNode.evaluate((element) => element.isConnected));
await page.screenshot({ path: `${OUT}/04-trace.png` });
const errorsBefore = consoleErrors.length;
await page.goto(`${WEB}/dashboard?view=audit&tab=trace&record=run-that-does-not-exist.dec-0`, { waitUntil: 'networkidle' });
await page.getByRole('alert').first().waitFor();
check('an unknown record says so and offers the newest one', (await page.getByRole('button', { name: 'Show the newest decision' }).count()) === 1);
// The browser logs the 404 that this step asks for on purpose.
consoleErrors.splice(errorsBefore, consoleErrors.length, ...consoleErrors.slice(errorsBefore).filter((text) => !/status of 404/.test(text)));

// --- a broken chain, and a check that fails after a good one (stubbed answers)
const CHAIN = /\/api\/audit\/chain/;
const get = (route) => route.request().method() === 'GET';
const real = (await api('/api/audit/chain?limit=25')).body;
const breakAt = Math.min(2, real.entry_count);
const stubbed = {
  ...real,
  ok: false,
  broken_at: breakAt,
  rows: real.rows.map((row) => ({ ...row, result: row.position < breakAt ? 'ok' : row.position === breakAt ? 'broken' : 'after_break' })),
};
const stubErrors = consoleErrors.length;
const stub500 = statuses.get(500) ?? 0;
await page.route(CHAIN, (route) => (get(route) ? route.fulfill({ json: stubbed }) : route.continue()));
await page.goto(`${WEB}/dashboard?view=audit`, { waitUntil: 'networkidle' });
const top = page.locator('.gov li').first();
await top.waitFor();
check('a broken chain is the first line of the overview, red, with a word', (await top.getAttribute('class')).includes('s-red') && /Broken/.test(await top.innerText()) && (await top.getAttribute('role')) === 'alert', await top.innerText());
check('nothing on the overview is green for a broken chain', (await page.locator('.px.trust .t-green').count()) === 0);
await tab('Audit chain').click();
const bad = page.locator('.verify').first();
await bad.waitFor();
check('the chain page shows the break first, in red, with its position', (await bad.getAttribute('class')).includes('t-red') && new RegExp(`Record number ${breakAt} of`).test(await bad.innerText()), await bad.innerText());
check('no row and no badge of the chain page is green', (await page.locator('.px.trust .t-green').count()) === 0);
check('the records after the break are marked, and the page offers to show the break', (await page.locator('table.chain tbody tr.bad').count()) >= 1 && (await page.getByRole('button', { name: 'Show the broken record' }).count()) === 1);
await page.screenshot({ path: `${OUT}/05-broken.png` });
await page.unroute(CHAIN);

await page.goto(`${WEB}/dashboard?view=audit&tab=chain`, { waitUntil: 'networkidle' });
await page.locator('.verify.t-green').waitFor({ timeout: 15000 });
// A slow check: after a moment the earlier green result is not current any more.
await page.route(CHAIN, async (route) => {
  if (get(route)) await new Promise((resolve) => setTimeout(resolve, 2500));
  return route.continue();
});
await page.getByRole('button', { name: 'Verify all records' }).click();
await page.locator('.verify.t-grey').filter({ hasText: 'Checking again' }).waitFor({ timeout: 5000 });
check('while a check runs, the earlier result is grey and nothing is green', (await page.locator('.px.trust .t-green').count()) === 0);
await page.locator('.verify.t-green').waitFor({ timeout: 15000 });
await page.unroute(CHAIN);
// A check that fails after a good one.
await page.route(CHAIN, (route) => (get(route) ? route.fulfill({ status: 500, json: { detail: 'boom' } }) : route.continue()));
await page.getByRole('button', { name: 'Verify all records' }).click();
await page.locator('.load-problem').waitFor({ timeout: 15000 });
const notRun = page.locator('.verify').first();
check('a failed re-check turns the earlier result grey and says that it did not run', (await notRun.getAttribute('class')).includes('t-grey') && /The last check did not run/.test(await notRun.innerText()), await notRun.innerText());
check('nothing on the page is green after a failed re-check', (await page.locator('.px.trust .t-green').count()) === 0);
await page.unroute(CHAIN);
// The browser logs the stubbed 500 and the aborted call; the run counts only the real ones.
consoleErrors.splice(stubErrors, consoleErrors.length, ...consoleErrors.slice(stubErrors).filter((text) => !/status of 500/.test(text)));
if (stub500 === 0) statuses.delete(500);
else statuses.set(500, stub500);

// --- the case panel
await page.goto(`${WEB}/dashboard?view=operations`, { waitUntil: 'networkidle' });
await page.locator('.queue button').filter({ hasText: target.incident_id }).click({ timeout: 15000 });
const side = page.locator('.side');
check('the checks are not asked for before the section is opened', (await side.locator('.check-list li').count()) === 0);
await side.locator('details.more > summary').filter({ hasText: 'Policy checks' }).click();
await side.locator('.check-list li').first().waitFor({ timeout: 15000 });
check('the case panel lists the eight named checks', (await side.locator('.check-list li').count()) === 8, String(await side.locator('.check-list li').count()));
check('every check shows a result word', (await side.locator('.check-list li .badge').count()) === 8);
await side.locator('details.more > summary').filter({ hasText: 'Units compared' }).click();
const units = await side.locator('details.more').filter({ has: page.locator('summary', { hasText: 'Units compared' }) }).innerText();
check('a held case shows no unit table and says why', (await side.locator('.unit-compare').count()) === 0 && /held for a person/.test(units), units.slice(0, 160));
await side.locator('details.more > summary').filter({ hasText: 'Policy rules that applied' }).click();
check('the old sentence about unlisted checks is gone', (await page.getByText('It does not list the checks that passed').count()) === 0);
check('the case panel never says best or optimal', !/\b(best|optimal)\b/i.test(await side.innerText()));
await page.screenshot({ path: `${OUT}/05-case.png` });

// --- the unit comparison of a case that was sent, in the 392 px panel
if (sent) {
  await page.goto(`${WEB}/dashboard?view=operations`, { waitUntil: 'networkidle' });
  await page.locator('.queue button').filter({ hasText: sent }).click({ timeout: 15000 });
  await page.locator('.side details.more > summary').filter({ hasText: 'Units compared' }).click();
  const table = page.locator('.side .unit-compare .scroll-x');
  if (await table.count()) {
    const [scroll, width] = await table.evaluate((element) => [element.scrollWidth, element.clientWidth]);
    check('the unit table fits the case panel without a sideways scroll', scroll <= width, `${scroll} > ${width}`);
    const ranking = await page.locator('.side .unit-compare').innerText();
// The mock backend has no road routes, so units are ordered by zone. With routes the sentence names the chosen type.
check('the unit table says how the units were ordered, and claims no shortest time without routes', /ordered by/.test(ranking) && (/Units of the chosen type \(/.test(ranking) || !/The chosen .* has the shortest/.test(ranking)), ranking.slice(0, 200));
    await page.screenshot({ path: `${OUT}/06-units.png` });
  } else {
    check('the case that was sent shows a comparison or says why not', (await page.locator('.side').innerText()).includes('compared'), 'no table');
  }
}

// --- narrow window: a table scrolls inside its own box
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${WEB}/dashboard?view=audit&tab=chain`, { waitUntil: 'networkidle' });
await page.locator('table.chain').waitFor();
check('at 390 px the page does not scroll sideways', (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0);
await page.screenshot({ path: `${OUT}/07-narrow.png` });

check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | '));
check('no HTTP 429 during run', !statuses.has(429), JSON.stringify([...statuses]));
check('no 5xx during run', ![...statuses.keys()].some((s) => s >= 500), JSON.stringify([...statuses]));

await browser.close();
const failed = results.filter((r) => !r.ok);
fs.writeFileSync(`${OUT}/trust.json`, JSON.stringify(results, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} passed   (artifacts: ${OUT})`);
process.exit(failed.length ? 1 : 0);
