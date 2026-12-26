// The simulated trip as the Presenter shows it. This drives and resets an explicitly disposable mock server.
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
  const page = await browser.newPage({ baseURL, viewport: { width: 1366, height: 768 } });
  page.setDefaultTimeout(70000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => dialog.accept());
  const data = async () => (await page.request.get('/api/dashboard?include_execution=true')).json();
  const post = async (action, body = {}) =>
    assert.ok((await page.request.post('/api/simulation/' + action, { data: body })).ok(), action);
  const until = async (test, what) => {
    for (let i = 0; i < 240; i++) {
      if (await test()) return;
      await page.waitForTimeout(250);
    }
    assert.fail(what);
  };
  const shot = (name) => page.screenshot({ path: join(tmpdir(), `execution-${name}.png`) });

  assert.equal((await data()).state.feed_mode, 'mock');
  await post('reset', { session_seed: 1, scenario_seed: 1 });
  await post('bad-data', { mode: 'conflicting_reports' });
  const previous = (await data()).execution.session;
  await page.goto('/dashboard?mode=presenter');
  const side = page.locator('.p-side');
  const bar = page.locator('.p-bar');
  const top = page.locator('.p-top');
  const button = (name) => bar.getByRole('button', { name, exact: true });
  // The ten steps of the story, as the counter of the seven stages names them.
  const STEPS = ['1 of 7: Report', '2 of 7: Verification, part 1', '2 of 7: Verification, part 2', '3 of 7: Analysis', '4 of 7: Decision, part 1', '4 of 7: Decision, part 2', '5 of 7: Dispatch, part 1', '5 of 7: Dispatch, part 2', '6 of 7: Travel', '7 of 7: Resolution'];
  const onStep = (number) => side.getByText(new RegExp(`^Stage ${STEPS[number - 1]}`)).waitFor();
  const start = async (index) => {
    await page.locator('.p-cards button').nth(index).click();
    await onStep(1);
  };

  await top.getByRole('button', { name: '2D' }).click();
  await page.locator('.p-map .leaflet-container').waitFor();
  await start(0);
  await bar.locator('.p-line button').filter({ hasText: 'Dispatch' }).click();
  await side.getByRole('heading', { name: 'Help is on the way' }).waitFor();
  await button('Pause').click();
  await until(async () => !(await data()).state.running, 'Pause stops the clock');
  await page.waitForTimeout(3500); // two polls
  const paused = await data();
  assert.notEqual(paused.execution.session, previous);
  assert.equal(paused.state.incident_count, 1);
  const unit = paused.execution.units.find((u) => u.incident_id);
  assert.equal(unit.resource_id, 'fire-01');
  assert.equal(unit.phase, 'travelling');
  assert.ok(unit.eta_s > 0 && unit.route.length > 1);
  const seconds = Math.round(unit.eta_s);
  const left = seconds < 60 ? `about ${seconds} s` : `about ${Math.floor(seconds / 60)} min${seconds % 60 ? ` ${seconds % 60} s` : ''}`;
  await side.getByText(left).first().waitFor();
  await shot('map');
  await top.getByRole('button', { name: '3D' }).click();
  await page.locator('.p-map canvas').first().waitFor();
  await page.waitForTimeout(2500);
  await shot('city');
  assert.deepEqual((await data()).execution, paused.execution, 'nothing moves while the clock is stopped');
  // Looking back must not start the unit either.
  await button('Previous').click();
  await onStep(8);
  await page.keyboard.press('ArrowRight');
  await onStep(9);
  assert.deepEqual((await data()).execution, paused.execution);
  console.log('Pause, map, 3D city and looking back agree on', unit.resource_id, unit.progress);

  const speed = bar.getByLabel('Speed');
  await speed.selectOption('2');
  await until(async () => (await data()).execution.speed === 2, 'the speed changes');
  await button('Play').click();
  await until(async () => (await data()).state.running, 'Play starts the clock');
  await page.context().setOffline(true);
  await page.getByText(/BACKEND UNREACHABLE/).waitFor();
  await top.getByText('Disconnected').waitFor();
  await page.context().setOffline(false);
  await top.getByText('Clock running').waitFor();
  assert.equal((await data()).execution.session, paused.execution.session, 'a reconnect keeps the session');

  // Another screen stops the clock. The Presenter says so and does not fight over it.
  await post('pause');
  await bar.getByText(/changed outside the Presenter/).waitFor();
  await page.waitForTimeout(3500);
  assert.equal((await data()).state.running, false);
  await button('Play').click();
  await until(async () => (await data()).state.running, 'Play takes the clock back');

  await until(async () => !(await speed.isDisabled()), 'the speed can be set');
  await speed.selectOption('8');
  await side.getByText('Fire Truck FIRE-01 is on scene').first().waitFor();
  await shot('response');
  await onStep(10);
  await button('Replay').waitFor();
  await until(async () => (await data()).execution.events.some((e) => e.phase === 'released'), 'the unit returns');
  const after = await data();
  assert.deepEqual(
    after.execution.events.filter((e) => e.resource_id === unit.resource_id).map((e) => e.phase),
    ['assigned', 'dispatched', 'travelling', 'arrived', 'responding', 'resolved', 'returning', 'released'],
  );
  assert.equal(after.resources.resources.find((r) => r.resource_id === unit.resource_id).status, 'available');
  assert.equal(after.incidents.incidents[0].lifecycle, 'resolved');
  assert.deepEqual(after.decisions, paused.decisions);
  // The one new record is the end of the response. The records of the decision stay as they were.
  const known = new Set(paused.audit.entries.map((entry) => entry.entry_id));
  const added = after.audit.entries.filter((entry) => !known.has(entry.entry_id));
  assert.deepEqual(added.map(({ action, actor }) => [action, actor]), [['INCIDENT_RESOLVED', 'system']]);
  assert.deepEqual(after.audit.entries.filter((entry) => known.has(entry.entry_id)), paused.audit.entries);
  // A closed case can still be read from the start.
  await bar.locator('.p-line button').filter({ hasText: 'Report' }).click();
  await onStep(1);
  await side.getByText('operator-01', { exact: true }).waitFor();
  await button('Play').waitFor();
  await page.waitForTimeout(8500); // longer than one step is shown
  await onStep(1);
  await shot('released');
  console.log('Reconnect, outside pause, speed, arrival, return, release and unchanged decision and audit passed');

  // An incident of the running session can be followed without a claim on its clock.
  await button('Reset').click();
  await page.getByRole('heading', { name: 'Choose a scenario' }).waitFor();
  assert.equal((await data()).execution.events.length, 0);
  await post('execution', { speed: 8 });
  await post('resume');
  await post('incident', { incident_type: 'accident', zone: 'central', severity: 'severe', lat: 34.007, lon: 71.575 });
  await page.getByLabel('Or follow an incident').locator('option').nth(1).waitFor({ state: 'attached' });
  await page.getByLabel('Or follow an incident').selectOption({ index: 1 });
  await onStep(1);
  assert.equal(await page.locator('.sim-tag').innerText(), 'Simulated session');
  assert.equal((await data()).state.running, true, 'following does not stop the clock');
  assert.equal(await bar.getByLabel('Speed').count(), 0);

  // The simulation is reset on another screen: the story says that its case is gone.
  await post('reset');
  await side.getByText(/is not in the latest data/).waitFor();
  await side.getByRole('button', { name: 'Choose a scenario' }).click();
  await page.getByRole('heading', { name: 'Choose a scenario' }).waitFor();
  console.log('Following an incident and an outside reset passed');

  // --- The clock is given back in the awkward cases too
  const running = async () => (await data()).state.running;
  const leave = () => page.getByRole('button', { name: 'City Operations' }).first().click();
  const enter = async () => {
    await page.goto('/dashboard?mode=presenter');
    await until(() => page.locator('.p-cards button').first().isEnabled(), 'the page is ready');
  };
  await start(0);
  await page.route('**/api/simulation/resume', (route) => route.fulfill({ status: 500, json: { detail: 'no answer' } }), { times: 1 });
  await bar.locator('.p-line button').filter({ hasText: 'Dispatch' }).click();
  await page.getByText(/clock could not be started/).first().waitFor();
  assert.equal(await running(), false);
  await leave();
  await until(running, 'a failed start of the clock is made good when the page is left');

  await enter();
  const old = await (await page.request.get('/api/dashboard?limit=50&include_execution=true')).text();
  await page.route('**/api/dashboard*', (route) => route.fulfill({ contentType: 'application/json', body: old }));
  await page.locator('.p-cards button').first().click();
  await side.getByRole('button', { name: 'Choose a scenario' }).waitFor();
  await side.getByText('Loading the case…').waitFor();
  assert.equal(await side.getByText(/reset outside/).count(), 0, 'old data is not a reset by somebody else');
  assert.equal(await running(), false);
  await side.getByRole('button', { name: 'Choose a scenario' }).click();
  await until(running, 'the clock is given back although the new session was never on screen');
  await page.unroute('**/api/dashboard*');

  // The browser can bring a closed page back from its memory.
  await enter();
  await start(0);
  assert.equal(await running(), false);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await until(running, 'a closed page gives the clock back');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await until(async () => !(await running()), 'the page takes its clock again');
  await page.waitForTimeout(3500);
  assert.equal(await bar.getByText(/changed outside/).count(), 0, 'the page does not blame somebody else for its own change');
  assert.deepEqual(errors, []);
  console.log('A failed clock request, late data and a page that comes back passed');
} finally {
  await browser.close();
}
