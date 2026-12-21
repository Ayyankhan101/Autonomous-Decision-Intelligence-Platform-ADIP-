// Resets the local simulation. Use only a disposable mock API with an in-memory audit.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const baseURL = process.env.THROWAWAY_MOCK_BASE;
assert.match(baseURL ?? '', /^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
const browser = await chromium.launch({
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({
    baseURL,
    viewport: { width: 1366, height: 768 },
  });
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const snapshot = async () =>
    (await page.request.get('/api/dashboard')).json();
  assert.equal((await snapshot()).state.feed_mode, 'mock');
  const reset = async () =>
    assert.ok(
      (
        await page.request.post('/api/simulation/reset', {
          data: { session_seed: 1, scenario_seed: 1 },
        })
      ).ok(),
    );
  await reset();
  await page.goto('/dashboard?mode=presenter');
  const side = page.locator('.guide-layout>aside');
  const run = async (index) => {
    await side.locator('select').first().selectOption({ index });
    await side.locator('.guide-start').click();
  };
  const visible = async (text) => side.getByText(text).first().waitFor();
  // Keep exercising the original, explicitly illustrative fallback.
  await side.getByLabel('Run eligible assignments until reset').uncheck();
  await run(0);
  await visible(/Illustrate journey/);
  await page.locator('.guided>details').last().locator('summary').click();
  await page.locator('.guide-evidence').waitFor();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(tmpdir(), 'p3city.png') });
  await side.getByText(/Illustrate journey/).click();
  const progress = side.locator('progress');
  await progress.waitFor();
  const controls = page.locator('.guided>header');
  await controls.getByText('Pause', { exact: true }).click();
  await controls.getByText('Resume', { exact: true }).waitFor();
  await page.waitForTimeout(300);
  const value = () => progress.evaluate((p) => p.value);
  const paused = await value();
  await page.waitForTimeout(600);
  assert.equal(await value(), paused);
  await controls.getByText('Resume', { exact: true }).click();
  await page.waitForFunction(
    (old) => document.querySelector('.guided progress')?.value > old,
    paused,
  );
  console.log('Response and illustrative pause / resume passed');
  await page.locator('.guide-tools button').first().click();
  await page.locator('.guide-scene .leaflet-container').waitFor();
  await run(1);
  const options = side.locator('[aria-label="Inspect incident"] option');
  await options.nth(2).waitFor({ state: 'attached' });
  assert.equal((await snapshot()).state.incident_count, 3);
  await run(2);
  await page.getByRole('heading',{name:'Human review required'}).waitFor();
  await visible(/No confirmed assignment/);
  assert.equal(await side.getByText(/Illustrate journey/).count(), 0);
  const before = await snapshot();
  assert.equal(before.state.incident_count, 4);
  await run(3);
  await visible(/server reports no change/);
  assert.deepEqual(await snapshot(), before);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  await reset();
  await page.getByRole('heading',{name:'Ready to begin'}).waitFor();
  assert.equal(await options.count(), 0);
  assert.equal(await progress.count(), 0);
  assert.deepEqual(errors, []);
  console.log('Competition, review, isolation, mobile width and reset passed');
} finally {
  await browser.close();
}
