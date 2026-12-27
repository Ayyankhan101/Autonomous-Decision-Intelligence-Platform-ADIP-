// The two Presenter stories: what each step says, who decides, and that a held case moves nothing.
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
  const page = await browser.newPage({ baseURL, viewport: { width: 1366, height: 768 } });
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const dialogs = [];
  let answer = true;
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    void (answer ? dialog.accept() : dialog.dismiss());
  });
  const data = async () => (await page.request.get('/api/dashboard?include_execution=true')).json();
  const post = async (path, body = {}) => assert.ok((await page.request.post('/api/' + path, { data: body })).ok(), path);
  const until = async (test, what) => {
    for (let i = 0; i < 80; i++) {
      if (await test()) return;
      await page.waitForTimeout(250);
    }
    assert.fail(what);
  };
  const shot = (name) => page.screenshot({ path: join(tmpdir(), `presenter-${name}.png`) });

  const side = page.locator('.p-side');
  const bar = page.locator('.p-bar');
  const button = (name) => bar.getByRole('button', { name, exact: true });
  // The ten steps of the story, as the counter of the seven stages names them.
  const STEPS = ['1 of 7: Report', '2 of 7: Verification, part 1', '2 of 7: Verification, part 2', '3 of 7: Analysis', '4 of 7: Decision, part 1', '4 of 7: Decision, part 2', '5 of 7: Dispatch, part 1', '5 of 7: Dispatch, part 2', '6 of 7: Travel', '7 of 7: Resolution'];
  const onStep = (number) => side.getByText(new RegExp(`^Stage ${STEPS[number - 1]}`)).waitFor();
  // Step 1 lasts seven seconds. On a slow computer the story can be further on before this script looks.
  const backToStart = async () => {
    await side.waitFor();
    if (!(await button('Play').isVisible())) await button('Pause').click();
    await button('Play').waitFor();
    await chapter('Report').click();
    await onStep(1);
  };
  const off = async (name) => (await button(name).getAttribute('aria-disabled')) === 'true';
  const chapter = (name) => bar.locator('.p-line button').filter({ hasText: name });
  const idle = ({ execution }) => execution.units.every((unit) => unit.phase === 'available' && !unit.incident_id);

  assert.equal((await data()).state.feed_mode, 'mock');
  await post('simulation/reset', { session_seed: 1, scenario_seed: 1 });
  // An earlier incident: a story must not start on top of it, and must not remove it without a question.
  await post('simulation/incident', { incident_type: 'fire', zone: 'south', severity: 'minor' });
  await page.goto('/dashboard?mode=presenter');
  await page.getByRole('heading', { name: 'Choose a scenario' }).waitFor();
  const cards = page.locator('.p-cards button');
  assert.equal(await cards.count(), 2);
  await page.getByLabel('Or follow an incident').locator('option').nth(1).waitFor({ state: 'attached' });

  // --- Scenario A: policy approves, and the clock waits for the story
  answer = false;
  await cards.first().click();
  await until(() => dialogs.length === 1, 'a story that removes other incidents asks first');
  assert.match(dialogs[0], /clear the current incidents/);
  assert.equal(await side.count(), 0, 'nothing starts after "Cancel"');
  assert.equal((await data()).state.incident_count, 1);
  answer = true;
  await cards.first().click();
  await backToStart();
  let now = await data();
  assert.equal(now.state.incident_count, 1);
  assert.equal(now.incidents.incidents[0].incident_type, 'fire');
  assert.equal(now.incidents.incidents[0].zone, 'north');
  assert.equal(now.state.running, false, 'the clock is held while the decision is explained');
  const time = now.state.simulated_time;

  for (const [key, number] of [['ArrowRight', 2], ['PageDown', 3], ['ArrowLeft', 2], ['PageUp', 1], ['ArrowRight', 2]]) {
    await page.keyboard.press(key);
    await onStep(number);
  }
  for (let number = 3; number <= 8; number++) {
    assert.equal(await page.locator('.sim-tag').innerText(), 'Simulated scenario');
    await button('Next').click();
    await onStep(number);
  }
  await side.getByRole('heading', { name: 'A unit is assigned' }).waitFor();
  now = await data();
  assert.equal(now.state.simulated_time, time, 'no simulated time passes before the dispatch');
  assert.equal(now.execution.units.filter((unit) => unit.phase === 'assigned').length, 1);
  await chapter('Verification').click();
  await onStep(2);
  await chapter('Verification').click();
  await onStep(3);
  assert.ok(await chapter('Travel').isDisabled(), 'a step that has not happened cannot be opened');
  await side.getByRole('button', { name: /latest step/ }).click();
  await onStep(8);
  await shot('a-dispatch');

  // The 3D city: a place that a person moved to stays, step after step, until the camera is given back.
  const seg = page.locator('.p-top').getByRole('group', { name: 'View' });
  await seg.getByRole('button', { name: '3D' }).click();
  const canvas = page.locator('.city-canvas canvas');
  const pin = page.locator('.city-pin[aria-pressed=true]');
  const height = async () => (await pin.boundingBox())?.y ?? -1000;
  await pin.waitFor();
  const story = page.getByRole('button', { name: 'Follow the story' });
  assert.equal(await story.count(), 0, 'the story has the camera');
  for (let i = 0; i < 3; i++) await canvas.press('ArrowDown');
  await story.waitFor();
  await page.waitForTimeout(1500);
  const moved = await height();
  await button('Previous').click();
  await onStep(7);
  await page.waitForTimeout(3000);
  assert.ok(Math.abs((await height()) - moved) < 40, 'another step does not take the camera back');
  await story.click();
  await until(async () => Math.abs((await height()) - moved) > 60, 'the camera goes back to the story');
  assert.equal(await story.count(), 0);
  await seg.getByRole('button', { name: '2D' }).click();
  console.log('Scenario A: question, held clock, keyboard, timeline and looking back and the 3D camera passed');

  // --- Scenario B: two reports, a hold, and nothing that moves
  await bar.getByLabel('Scenario').selectOption('B');
  await page.getByRole('heading', { name: 'Choose a scenario' }).waitFor();
  assert.equal((await data()).state.incident_count, 0, 'a reset clears the story');
  await until(() => cards.first().isEnabled(), 'the reset is finished');
  await page.locator('body').focus();
  await page.keyboard.press('Space');
  await backToStart();
  assert.equal(dialogs.length, 2, 'the story on screen is replaced without a question');
  await side.getByText('operator-01', { exact: true }).waitFor();
  assert.equal(await side.getByText('sensor-alt-02').count(), 0, 'the first step shows the original report only');
  const HOLD = 'Automatic dispatch is on hold because this report requires verification.';
  let told = '';
  for (let number = 2; number <= 6; number++) {
    await button('Next').click();
    await onStep(number);
    if (number === 3) {
      await side.getByText(/^2\. sensor-alt-02/).waitFor();
      await side.getByText(/^1\. operator-01/).waitFor();
      await shot('b-reports');
    }
    const text = await side.innerText();
    if (number >= 5) assert.ok(text.includes(HOLD), `step ${number} says why nothing is sent`);
    told += text;
    assert.ok(idle(await data()), `no vehicle has a task at step ${number}`);
  }
  assert.equal(told.replaceAll(/(N|n)either (is treated )?as false/g, '').match(/\b(false|fake|hoax)\b/i), null, 'no report is called false');
  assert.ok(await off('Next'));
  assert.ok(await off('Play'), 'a story cannot play past a person');
  await chapter('Decision').getByText('Awaiting review').waitFor();
  await bar.getByRole('status').getByText(/Awaiting review/).waitFor();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(500);
  await onStep(6);
  await side.getByText('Recommended next step:').waitFor();
  await shot('b-held');

  const form = page.getByRole('dialog', { name: 'Sign your decision' });
  const sign = async (action, type, reason) => {
    await side.getByRole('button', { name: action }).click();
    assert.equal(await form.locator('select').first().inputValue(), type);
    await form.locator('textarea').first().fill(reason);
    await page.waitForTimeout(1200); // the preview of the impact decides which fields are needed
    for (const select of await form.locator('select').all())
      if ((await select.inputValue()) === '') await select.selectOption({ index: 1 });
    for (const box of await form.locator('input[type=checkbox]').all()) await box.check();
    // The keys belong to the form while it is open.
    await form.locator('textarea').first().press('ArrowLeft');
    await form.getByRole('button', { name: 'Sign decision' }).click();
    await form.waitFor({ state: 'hidden' });
  };
  const signed = async () => (await data()).decisions.decisions.at(-1).override;
  await sign('Ask for more verification', 'ESCALATE_TO_HUMAN', 'Send a patrol to look first.');
  await side.getByText(/A person asked for another check/).first().waitFor();
  assert.equal((await signed()).reason, 'Send a patrol to look first.');
  await onStep(6);
  assert.ok(await off('Next'), 'the case still waits for a person');
  assert.ok(idle(await data()));
  await sign('Approve and send a unit', 'ASSIGN_RESOURCES', 'The patrol confirmed two injured people.');
  await until(async () => !(await off('Next')), 'the story goes on after the signature');
  await onStep(6);
  await side.getByText(/The patrol confirmed two injured people/).first().waitFor();
  now = await data();
  assert.equal(now.execution.units.filter((unit) => unit.phase === 'assigned').length, 1);
  assert.equal(now.state.running, false, 'the unit still waits for its step');
  const written = JSON.stringify(now.audit);
  for (const reason of ['Send a patrol to look first.', 'The patrol confirmed two injured people.'])
    assert.ok(written.includes(reason), 'the audit log has the reason: ' + reason);
  await button('Next').click();
  await onStep(7);
  await side.getByRole('table').waitFor();
  console.log('Scenario B: first report, conflict, hold, further verification and approval passed');

  // --- The approved unit makes the whole journey: it leaves, drives by road, arrives, and the case closes
  const strip = page.getByTestId('map-strip');
  const trip = async () => (await data()).execution.units.find((unit) => unit.incident_id);
  assert.equal((await trip()).phase, 'assigned', 'nothing has left before the departure');
  await button('Next').click();
  await onStep(8);
  await button('Next').click();
  await until(async () => (await trip())?.phase === 'travelling', 'the unit leaves after the departure');
  await strip.getByRole('progressbar').waitFor();
  await strip.getByText(/^about .* left$/).waitFor();
  const first = await trip();
  assert.ok(first.route.length > 2, 'the trip follows roads');
  await until(async () => (await trip())?.progress > first.progress || (await trip())?.phase !== 'travelling', 'the unit makes progress');
  await until(async () => (await data()).execution.events.some((event) => event.phase === 'arrived'), 'the unit arrives');
  await until(async () => (await data()).incidents.incidents[0].lifecycle === 'resolved', 'the case closes after the response');
  await chapter('Resolution').click();
  await onStep(10);
  await shot('b-resolved');
  const order = (await data()).execution.events.filter((event) => event.resource_id === first.resource_id).map((event) => event.phase);
  assert.deepEqual(order.slice(0, 6), ['assigned', 'dispatched', 'travelling', 'arrived', 'responding', 'resolved']);
  console.log('Scenario B: departure, road travel, arrival and resolution passed');

  // --- Scenario B again, rejected by a person: no vehicle is ever involved
  await button('Reset').click();
  await cards.nth(1).click();
  await backToStart();
  await chapter('Decision').click();
  await onStep(5);
  await page.keyboard.press('ArrowRight');
  await sign('Reject and close', 'DISMISS_INCIDENT', 'The caller withdrew the report.');
  await until(async () => (await data()).incidents.incidents[0].lifecycle === 'resolved', 'the case closes');
  await chapter('Resolution').click();
  await onStep(10);
  await side.getByText(/The caller withdrew the report/).first().waitFor();
  now = await data();
  assert.ok(idle(now));
  assert.equal(now.execution.events.length, 0, 'no vehicle had a task at any time');
  assert.equal(await chapter('Dispatch').isDisabled(), true);
  await chapter('Dispatch').getByText('No unit sent').waitFor();
  await shot('b-closed');
  await side.getByRole('button', { name: 'Open decision record' }).click();
  await page.locator('.trust-audit-page :visible', { hasText: now.incidents.incidents[0].incident_id }).first().waitFor();
  assert.match(page.url(), /history/);
  console.log('Scenario B: rejection, reason and decision record passed');

  // --- Leaving in the middle gives the clock back, and a small screen has no sideways scroll
  await page.goto('/dashboard?mode=presenter');
  await cards.nth(0).click();
  await until(() => dialogs.length === 3, 'the closed case of the last story is somebody else’s now');
  await backToStart();
  assert.equal((await data()).state.running, false);
  await page.getByRole('button', { name: 'City Operations' }).first().click();
  await until(async () => (await data()).state.running, 'the clock runs again after the page is left');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dashboard?mode=presenter');
  await cards.first().waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await cards.nth(1).click();
  await backToStart();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await shot('small');

  // --- Nothing plays by itself for a person who asks for less motion
  const calm = await browser.newPage({ baseURL, viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
  calm.on('pageerror', (error) => errors.push(error.message));
  calm.on('dialog', (dialog) => dialog.accept());
  await calm.goto('/dashboard?mode=presenter');
  await calm.locator('.p-cards button').first().click();
  await calm.getByText(/^Stage 1 of 7/).waitFor();
  await calm.locator('.p-bar').getByRole('button', { name: 'Play', exact: true }).waitFor();
  await calm.waitForTimeout(8000);
  await calm.getByText(/^Stage 1 of 7/).waitFor();
  assert.deepEqual(errors, []);
  console.log('Leaving, small screen and reduced motion passed');
} finally {
  await browser.close();
}
