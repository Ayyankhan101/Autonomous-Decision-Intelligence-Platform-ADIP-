// Exercise report success and server failure against a disposable JevCity instance.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const base = process.env.BASE ?? 'http://127.0.0.1:8200';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
try {
  // A previous journey test can leave the disposable session explicitly paused.
  const resetSession = await page.request.post(base+'/api/simulation/reset', {data:{}});
  assert.equal(resetSession.status(),200);
  await page.goto(`${base}/dashboard?mode=operations`, { waitUntil: 'networkidle' });
  await page.locator('[data-active-tab="operations"]').waitFor();
  const settings = () => page.locator('.app-sidebar').getByRole('button', { name: /^Settings/ }).click();
  // After a restart or a reset both the clock and simulated travel are off. One press starts both.
  const app = async () => (await page.request.get(`${base}/api/dashboard?include_execution=true`)).json();
  const mock = (await app()).state.feed_mode === 'mock';
  const clock = page.locator('.run-toggle');
  if (mock) {
    await clock.filter({ hasText: 'Simulation Paused · Start' }).click();
    await clock.filter({ hasText: 'Simulation Active' }).waitFor();
    const before = await app();
    assert.equal(before.execution.enabled, true);
    await page.waitForTimeout(2500);
    assert.ok((await app()).state.simulated_time > before.state.simulated_time, 'the clock moves');
    console.log('JevCity one press starts the clock and travel: passed');
  }
  await page.getByRole('button', { name: 'Report incident' }).click();
  const dialog = page.getByRole('dialog', { name: 'Report an incident' });
  await dialog.waitFor();
  const reject = route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"test outage"}' });
  await page.route('**/api/simulation/incident', reject);
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await page.getByText(/test outage/i).first().waitFor();
  assert.equal(await dialog.isVisible(), true);
  await page.unroute('**/api/simulation/incident', reject);
  const responsePromise = page.waitForResponse(r => r.url().endsWith('/api/simulation/incident') && r.request().method() === 'POST');
  await dialog.getByRole('button', { name: 'Send report' }).click();
  assert.equal((await responsePromise).status(), 200);
  await dialog.waitFor({ state: 'hidden' });
  if (mock) {
    // A paused simulation takes no report. The form says so, keeps the text and offers the way out.
    await clock.filter({ hasText: 'Simulation Active' }).click();
    await clock.filter({ hasText: 'Simulation Paused · Start' }).waitFor();
    await page.getByRole('button', { name: 'Report incident' }).click();
    await dialog.getByLabel('Note (optional)').fill('e2e: typed while paused');
    await dialog.getByRole('button', { name: 'Send report' }).click();
    await dialog.getByRole('alert').getByText('The simulation is paused.').waitFor();
    assert.doesNotMatch(await dialog.getByRole('alert').innerText(), /409|inject/);
    const saved = page.waitForResponse(r => r.url().endsWith('/api/simulation/incident') && r.status() === 200);
    await dialog.getByRole('button', { name: 'Resume and send' }).click();
    assert.equal((await saved).request().postDataJSON().notes, 'e2e: typed while paused');
    await dialog.waitFor({ state: 'hidden' });
    await clock.filter({ hasText: 'Simulation Active' }).waitFor();
    console.log('JevCity report while paused: passed');
  }
  await settings();
  const state = async () => (await page.request.get(`${base}/api/state`)).json();
  if (!(await state()).running) {
    await page.getByRole('button', { name: /^(Start|Resume) Simulation$/ }).click();
    await page.getByRole('button', { name: 'Pause Simulation' }).waitFor();
  }
  await page.getByRole('button', { name: 'Pause Simulation' }).click();
  await page.getByRole('button', { name: 'Resume Simulation' }).waitFor();
  assert.equal((await state()).running, false);
  await page.getByRole('button', { name: 'Resume Simulation' }).click();
  await page.getByRole('button', { name: 'Pause Simulation' }).waitFor();
  assert.equal((await state()).running, true);
  const refresh = page.waitForResponse(r => r.url().includes('/api/dashboard?') && r.status() === 200);
  await page.getByRole('button', { name: 'Refresh Data' }).click();
  await refresh;
  page.once('dialog', prompt => prompt.accept());
  const reset = page.waitForResponse(r => r.url().endsWith('/api/simulation/reset') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Reset Simulation' }).click();
  assert.equal((await reset).status(), 200);
  assert.equal((await state()).running, false);
  await page.getByRole('button', { name: 'Start Simulation' }).click();
  await page.getByRole('button', { name: 'Pause Simulation' }).waitFor();
  assert.equal((await state()).running, true);
  if (mock) assert.equal((await app()).execution.enabled, true, 'Start in Settings turns travel on as well');
  console.log('JevCity report, start, pause, resume, refresh and reset: passed');

  // Exercise the live context UI with deterministic data while the rest of
  // the browser stays connected to the isolated application.
  const now = Date.now();
  await page.route('**/api/feeds', route => route.fulfill({ json: {
    mode: 'live',
    running: true,
    feeds: [{ name: 'gdelt', ok: false, consecutive_failures: 1, events_last_poll: 1, total_events: 1 },
      { name: 'reliefweb', ok: false, detail: 'not_configured', consecutive_failures: 0, events_last_poll: 0, total_events: 0 }],
    advisories: [{ source: 'gdelt', title: 'Unverified news lead: regional report',
      retrieved_at: new Date(now - 3_600_000).toISOString(), stale_at: new Date(now - 3_000_000).toISOString(), stale: true }],
  } }));
  await page.reload({ waitUntil: 'networkidle' });
  await settings();
  const feedDetails = page.locator('.feed-tools');
  await feedDetails.getByText('GDELT · unavailable', { exact: true }).waitFor();
  await feedDetails.getByText('ReliefWeb · not configured', { exact: true }).waitFor();
  await feedDetails.getByText('Stale · cached', { exact: true }).waitFor();
  await feedDetails.getByText('Unverified news lead: regional report', { exact: true }).waitFor();
  // A feed is context only, so its headline never shows up among the incidents.
  await page.locator('.app-sidebar').getByRole('button', { name: /^City Operations/ }).click();
  await page.locator('.side-tabs').waitFor();
  assert.equal(await page.locator('.side').getByText(/regional report/i).count(), 0);
  console.log('JevCity feed context, stale cache, and unconfigured provider: passed');
} finally {
  await browser.close();
}
