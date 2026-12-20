// Run against a disposable local Civic Nova workbench session.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const base = process.env.CIVIC_BASE ?? 'http://127.0.0.1:18213';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
try {
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.locator('#status').getByText('Isolated simulation ready.').waitFor({ timeout: 30000 });
  assert.equal(await page.locator('#clear-selection').isDisabled(), true);
  await page.locator('#tour-toggle').click();
  assert.equal(await page.locator('#tour-panel').isVisible(), true);
  await page.locator('#tour-next').click();
  assert.match(await page.locator('#tour-counter').innerText(), /02/);
  await page.locator('#tour-close').click();
  await page.locator('#queue-search').fill('no-such-incident-unique');
  assert.match(await page.locator('#queue').innerText(), /No incidents match/);
  await page.locator('#queue-search').fill('');
  const firstIncident = await page.locator('#civic-incident option').nth(1).getAttribute('value');
  assert.ok(firstIncident);
  await page.locator('#civic-incident').selectOption(firstIncident);
  assert.match(await page.locator('#selection-heading').innerText(), new RegExp(firstIncident));
  assert.equal(await page.locator('#clear-selection').isEnabled(), true);
  await page.locator('#presentation-mode').click();
  assert.equal(await page.locator('#presentation-mode').getAttribute('aria-pressed'), 'true');
  await page.locator('#presentation-mode').click();
  await page.locator('#theme-mode').selectOption('dark');
  assert.equal(await page.locator('#theme-mode').inputValue(), 'dark');
  await page.locator('[data-tab="intelligence"]').click();
  assert.equal(await page.locator('#intelligence').isVisible(), true);
  assert.equal(await page.locator('#guide-next').isEnabled(), true);
  await page.locator('#guide-next').click();
  assert.match(await page.locator('#guide-step').innerText(), /2 \/ 5/);
  await page.locator('[data-tab="governance"]').click();
  assert.equal(await page.locator('#governance').isVisible(), true);
  await page.locator('[data-tab="operations"]').click();
  const stateBefore = await (await page.request.get(base + '/state')).json();
  const unauthorized = await page.request.post(base + '/scenario', { data: { incident_type: 'fire', zone: 'north', severity: 'minor', multi_report: false } });
  assert.equal(unauthorized.status(), 403);
  assert.equal((await (await page.request.get(base + '/state')).json()).experiments.length, stateBefore.experiments.length);
  await page.getByText('Inject a simulated incident', { exact: true }).click();
  await page.locator('#kind').selectOption('fire');
  const responsePromise = page.waitForResponse(r => r.url().endsWith('/scenario') && r.request().method() === 'POST');
  await page.locator('#scenario button[type=submit]').click();
  const response = await responsePromise;
  assert.equal(response.status(), 200);
  await page.locator('#status').getByText(/Experiment verified/).waitFor();
  const stateAfter = await (await page.request.get(base + '/state')).json();
  assert.equal(stateAfter.experiments.length, stateBefore.experiments.length + 1);
  assert.ok(stateAfter.snapshot.incidents.incidents.length > stateBefore.snapshot.incidents.incidents.length);
  assert.deepEqual(errors, []);
  console.log('Civic Nova browser controls and simulated incident: passed');
} finally {
  await browser.close();
}
