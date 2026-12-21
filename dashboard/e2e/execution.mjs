// This drives and resets an explicitly disposable mock server.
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
  page.setDefaultTimeout(70000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const data = async () =>
    await (
      await page.request.get('/api/dashboard?include_execution=true')
    ).json();
  const post = async (action, body = {}) =>
    assert.ok(
      (
        await page.request.post('/api/simulation/' + action, { data: body })
      ).ok(),
    );
  assert.equal((await data()).state.feed_mode, 'mock');
  await post('reset', { session_seed: 1, scenario_seed: 1 });
  await post('bad-data',{mode:'conflicting_reports'});
  const previous=(await data()).execution.session;
  await page.goto('/dashboard?mode=presenter');
  const tools = page.locator('.guide-tools');
  const header = page.locator('.guided>header');
  const phase = (name) =>
    page
      .locator('[data-stage="' + name + '"]')
      .first()
      .waitFor();
  const shot = (name) =>
    page.screenshot({ path: join(tmpdir(), 'phase4-' + name + '.png') });
  await tools.getByText('2D Map').click();
  page.once('dialog',dialog=>dialog.accept());
  await page.locator('.guide-start').click();
  await phase('travelling');
  await header.getByText('Pause', { exact: true }).click();
  await header.getByText('Resume', { exact: true }).waitFor();
  const paused = await data();
  assert.notEqual(paused.execution.session,previous);
  assert.equal(paused.state.incident_count,1);
  assert.equal(paused.incidents.incidents[0].incident_type,'fire');
  const unit = paused.execution.units.find((u) => u.phase === 'travelling');
  assert.equal(unit.resource_id, 'fire-03');
  assert.ok(unit.eta_s > 0 && unit.route.length > 1);
  await shot('map');
  await tools.getByText('3D City').click();
  await page.locator('.guide-scene canvas').first().waitFor();
  await page.waitForTimeout(2500);
  await shot('trip');
  const progress = page.locator('.execution-status progress').first();
  assert.equal(await progress.evaluate((node) => node.value), unit.progress);
  assert.deepEqual((await data()).execution, paused.execution);
  console.log(
    'Server pause, map and 3D confirmed',
    unit.resource_id,
    unit.progress,
  );
  await tools.getByText('2D Map').click();
  const speed = header.locator('select');
  await speed.selectOption('2');
  await page.waitForFunction(
    () => document.querySelector('.sim-speed select')?.value === '2',
  );
  await header.getByText('Resume', { exact: true }).click();
  await header.getByText('Pause', { exact: true }).waitFor();
  await page.context().setOffline(true);
  await page
    .getByText(/Disconnected/)
    .first()
    .waitFor();
  await page.context().setOffline(false);
  await header.getByText(/Running/).waitFor();
  assert.equal((await data()).execution.session, paused.execution.session);
  await speed.selectOption('8');
  await phase('responding');
  await shot('response');
  await phase('returning');
  await phase('released');
  const after = await data();
  const events = after.execution.events.filter(
    (e) => e.resource_id === unit.resource_id,
  );
  assert.deepEqual(
    events.map((e) => e.phase),
    [
      'assigned',
      'dispatched',
      'travelling',
      'arrived',
      'responding',
      'resolved',
      'returning',
      'released',
    ],
  );
  assert.equal(
    after.resources.resources.find((r) => r.resource_id === unit.resource_id)
      .status,
    'available',
  );
  assert.equal(after.incidents.incidents[0].lifecycle, 'resolved');
  assert.deepEqual(after.decisions, paused.decisions);
  assert.deepEqual(after.audit, paused.audit);
  await page.locator('.event-rail summary').click();
  await page
    .getByText('Simulation · arrived', { exact: true })
    .first()
    .waitFor();
  await shot('released');
  console.log(
    'Reconnected, speed, arrival, response, return, release and unchanged decision/audit confirmed',
  );
  await post('incident', {
    incident_type: 'accident',
    zone: 'central',
    severity: 'severe',
    lat: 34.007,
    lon: 71.575,
  });
  await page
    .getByLabel('Inspect incident')
    .locator('option')
    .nth(1)
    .waitFor({ state: 'attached' });
  await page.getByLabel('Inspect incident').selectOption({ index: 1 });
  await phase('responding');
  await post('reset');
  await page.locator('.guide-outcome').getByText('Ready to begin').waitFor();
  assert.equal((await data()).execution.events.length, 0);
  assert.equal(await page.locator('.execution-status').count(), 0);
  // Every story scenario starts clean, not only the first. A dirty session must not leak into the
  // human-review story, and the held case must still dispatch nobody.
  await post('incident', { incident_type: 'fire', zone: 'north', severity: 'severe' });
  await page.getByLabel('Inspect incident').locator('option').first().waitFor({ state: 'attached' });
  await page.locator('.guide-layout>aside select').first().selectOption({ index: 2 });
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('.guide-start').click();
  await page.getByRole('heading', { name: 'Human review required' }).waitFor();
  const held = await data();
  assert.equal(held.state.incident_count, 1, 'the earlier incident was cleared by the clean start');
  assert.ok(
    held.execution.units.every((u) => u.phase === 'available' && !u.incident_id),
    'a held case dispatches no vehicle',
  );
  assert.equal(await page.getByText(/Illustrate journey/).count(), 0);
  assert.deepEqual(errors, []);
  console.log('Accident response reset and clean human-review start passed');
} finally {
  await browser.close();
}
