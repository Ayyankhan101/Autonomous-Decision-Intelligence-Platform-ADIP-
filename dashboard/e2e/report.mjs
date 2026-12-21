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
  const guide = page.getByRole('button', { name: 'Hide guide' });
  if (await guide.isVisible()) await guide.click();
  const operations = () => page.locator('.app-sidebar').getByRole('button', { name: /Command Center/i }).click();
  await operations();
  await page.getByText('Simulation Director', {exact:true}).click();
  await page.getByRole('button', { name: 'Report Test Incident' }).click();
  const dialog = page.getByRole('dialog', { name: 'Report Test Incident' });
  await dialog.waitFor();
  const reject = route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"test outage"}' });
  await page.route('**/api/simulation/incident', reject);
  await dialog.getByRole('button', { name: 'Submit Report' }).click();
  await page.getByText(/test outage/i).first().waitFor();
  assert.equal(await dialog.isVisible(), true);
  await page.unroute('**/api/simulation/incident', reject);
  const responsePromise = page.waitForResponse(r => r.url().endsWith('/api/simulation/incident') && r.request().method() === 'POST');
  await dialog.getByRole('button', { name: 'Submit Report' }).click();
  assert.equal((await responsePromise).status(), 200);
  await dialog.waitFor({ state: 'hidden' });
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
  await operations();
  const feedDetails = page.locator('.feed-tools');
  await feedDetails.locator('summary').click();
  await feedDetails.getByText('GDELT · unavailable', { exact: true }).waitFor();
  await feedDetails.getByText('ReliefWeb · not configured', { exact: true }).waitFor();
  await feedDetails.getByText('Stale · cached', { exact: true }).waitFor();
  await feedDetails.getByText('Unverified news lead: regional report', { exact: true }).waitFor();
  await page.locator('.incidents-panel').waitFor();
  assert.equal(await page.locator('.incidents-panel').getByText(/regional report/i).count(), 0);
  console.log('JevCity feed context, stale cache, and unconfigured provider: passed');
} finally {
  await browser.close();
}
