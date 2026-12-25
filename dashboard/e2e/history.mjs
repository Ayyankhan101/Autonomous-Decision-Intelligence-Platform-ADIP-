// Decision History and Reports: filters, the record page, CSV and JSON export, the charts and the narrow window.
// Resets the local simulation and signs one override. Use only a disposable mock API with an in-memory audit:
//   JEVCITY_AUDIT_PATH=:memory: uv run uvicorn jevcity.api.app:app --port 8201
//   THROWAWAY_MOCK_BASE=http://127.0.0.1:8201 node history.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const baseURL = process.env.THROWAWAY_MOCK_BASE;
assert.match(baseURL ?? '', /^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ baseURL, viewport: { width: 1366, height: 768 }, acceptDownloads: true });
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const shot = (name) => page.screenshot({ path: join(tmpdir(), `history-${name}.png`) });
  const until = async (test, what) => {
    for (let i = 0; i < 80; i++) {
      if (await test()) return;
      await page.waitForTimeout(250);
    }
    assert.fail(what);
  };
  // The API guard allows 60 requests a minute for the page and this script together.
  const call = async (method, path, data) => {
    for (let i = 0; i < 6; i++) {
      const res = await page.request.fetch('/api/' + path, { method, data });
      if (res.status() !== 429) {
        assert.ok(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`);
        return res.json();
      }
      await page.waitForTimeout(Number(res.headers()['retry-after'] ?? 2) * 1000);
    }
    assert.fail(`${path} stays rate limited`);
  };
  const get = (path) => call('GET', path);
  const post = (path, data = {}) => call('POST', path, data);

  // --- seed: one case that policy allows, one that it holds, and a person who signs the hold
  await post('simulation/reset', { session_seed: 1, scenario_seed: 1 });
  await post('simulation/second-emergency', { incident_type: 'fire', zone: 'north' });
  await post('simulation/bad-data', { mode: 'conflicting_reports' });
  let hold;
  await until(async () => {
    hold = (await get('decisions')).decisions.findLast((decision) => decision.state === 'HOLD_FOR_HUMAN');
    return hold;
  }, 'a decision that is held for a person');
  const reason = '=HYPERLINK("http://example.test","x")';
  await post('overrides', {
    operator_id: 'e2e-reviewer',
    decision_id: hold.decision_id,
    override_type: 'ASSIGN_RESOURCES',
    reason,
    impact_ack: true,
    reason_code: 'EXTERNAL_CONTEXT',
    context_code: 'SCENE_REPORT',
  });
  await post('simulation/pause');
  let all;
  await until(async () => {
    all = await get('history/decisions?run=current&limit=500');
    return all.total >= 3 && all.rows.some((row) => row.override_type);
  }, 'the history holds the decisions and the signature');
  const signed = all.rows.find((row) => row.override_type);
  const open = all.rows.find((row) => row.policy_result === 'allowed') ?? all.rows[0];

  const hist = page.locator('.px.hist');
  const rows = hist.locator('.hx-table tbody tr');
  const settled = () => page.waitForFunction(() => document.querySelector('.hx-body')?.getAttribute('aria-busy') !== 'true');
  const texts = () => rows.allInnerTexts();
  const fits = (what) =>
    page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1).then((ok) => assert.ok(ok, `${what}: the page scrolls sideways`));
  const seen = [];

  // --- the list
  await page.goto('/dashboard?view=history');
  await hist.getByRole('navigation', { name: 'Decision History sections' }).waitFor();
  await until(async () => (await rows.count()) === Math.min(all.total, 50), 'the table shows the rows of the API');
  assert.equal(await hist.getByRole('button', { name: 'Decisions' }).getAttribute('aria-current'), 'page');
  assert.ok(await hist.getByLabel('This run only').isChecked(), '"This run only" is on by default');
  await hist.getByText(`1 to ${Math.min(all.total, 50)} of ${all.total}`).first().waitFor();
  for (const head of ['Decision', 'Incident', 'AI advice', 'Policy result', 'Final decision', 'Signed by', 'Unit', 'Outcome']) {
    await hist.getByRole('columnheader', { name: head, exact: true }).waitFor();
  }
  const first = (await texts())[0];
  assert.match(first, /dec-\d+/);
  assert.match(first, /UTC/, 'the time has a date and its zone');
  await fits('list at 1366');
  seen.push(await hist.innerText());
  await shot('list');

  // --- filters
  await hist.locator('.hx-filters').getByLabel('Zone').selectOption('north');
  await until(async () => (await texts()).length > 0 && (await texts()).every((text) => text.includes('North')), 'only the north zone');
  await hist.locator('.hx-filters').getByLabel('Zone').selectOption('');
  await hist.locator('.hx-filters').getByLabel('Policy result').selectOption('held');
  await until(async () => (await texts()).length > 0 && (await texts()).every((text) => text.includes('Held for a person')), 'only held decisions');
  await hist.locator('.hx-filters').getByLabel('Human decision').selectOption('yes');
  await until(async () => (await texts()).length > 0 && (await texts()).every((text) => text.includes('e2e-reviewer')), 'only signed records');
  await hist.getByRole('button', { name: 'Clear filters' }).click();
  await until(async () => (await rows.count()) === Math.min(all.total, 50), 'clearing the filters brings every row back');
  await hist.getByLabel('Search').fill('zzzz-no-such-thing');
  await hist.getByText('No record matches these filters').waitFor();
  await hist.getByRole('button', { name: 'Clear filters' }).click();
  await until(async () => (await rows.count()) > 0, 'rows after the search is cleared');
  await hist.getByLabel('Search').fill(signed.incident_id);
  await until(async () => (await texts()).length > 0 && (await texts()).every((text) => text.includes(signed.incident_id)), 'the search finds an incident');
  await hist.getByRole('button', { name: 'Clear filters' }).click();
  await hist.getByLabel('Stored from').fill('2030-01-02');
  await hist.getByLabel('Stored to').fill('2030-01-01');
  await hist.getByRole('alert').getByText(/From date is after the To date/).waitFor();
  assert.equal(await rows.count(), 0, 'a range that ends before it starts shows no table');
  await hist.getByRole('button', { name: 'Clear filters' }).click();
  const everything = page.waitForRequest((request) => request.url().includes('/api/history/decisions') && !request.url().includes('run=current'));
  await hist.getByLabel('This run only').uncheck();
  await everything;
  await hist.getByLabel('This run only').check();
  await settled();

  // --- a record, from the keyboard, and the way back
  await hist.locator('.hx-filters').getByLabel('Zone').selectOption('north');
  await until(async () => (await texts()).length > 0 && (await texts()).every((text) => text.includes('North')), 'north again');
  await rows.first().getByRole('link').focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(/record=/);
  for (const name of [/^Final decision$/, /^Original reports?$/, /^Why$/, /^AI assessment and policy decision$/, /^Policy checks$/, /^Timeline$/, /^Audit records$/]) {
    await hist.getByRole('heading', { name }).waitFor();
  }
  for (const voice of ['Severity classifier', 'Laya, AI adviser', 'Policy guardrail']) await hist.getByText(voice, { exact: true }).first().waitFor();
  await fits('record at 1366');
  seen.push(await hist.innerText());
  await page.goBack();
  await hist.getByRole('navigation', { name: 'Decision History sections' }).waitFor();
  assert.equal(await hist.locator('.hx-filters').getByLabel('Zone').inputValue(), 'north', 'the filters are kept when the reader comes back');
  await hist.getByRole('button', { name: 'Clear filters' }).click();

  // --- a signed record keeps the policy voice and adds a person
  await page.goto(`/dashboard?view=history&record=${encodeURIComponent(signed.uid)}`);
  await hist.getByRole('heading', { name: 'A person' }).waitFor();
  await hist.getByText('e2e-reviewer').first().waitFor();
  await hist.getByText(/Priority before the signature/).waitFor();
  await hist.getByText(/Checks of dec-/).waitFor();
  const trust = hist.getByRole('link', { name: /Trust & Audit/ }).first();
  const href = new URL(await trust.getAttribute('href'), baseURL);
  assert.equal(href.searchParams.get('view'), 'audit');
  assert.equal(href.searchParams.get('tab'), 'trace');
  assert.equal(href.searchParams.get('record'), signed.uid);
  await hist.getByRole('heading', { name: 'Audit records' }).waitFor();
  await hist.getByText(/convenience copy/).first().waitFor();
  seen.push(await hist.innerText());
  await shot('record');

  // --- ?case= shows the newest record of that incident in this run
  await page.goto(`/dashboard?view=history&case=${encodeURIComponent(open.incident_id)}`);
  await hist.getByRole('heading', { name: 'Final decision' }).waitFor();
  assert.ok((await hist.locator('.hx-rec-h').innerText()).includes(open.incident_id));
  await page.goto('/dashboard?view=history&case=inc-no-such-case');
  await hist.getByText('No record of this case in the current run').waitFor();

  // --- export of every row that matches
  await page.goto('/dashboard?view=history');
  await until(async () => (await rows.count()) > 0, 'the list is back');
  const [csv] = await Promise.all([page.waitForEvent('download'), hist.getByRole('button', { name: 'CSV' }).click()]);
  assert.equal(csv.suggestedFilename(), 'adip-decisions.csv');
  const bytes = readFileSync(await csv.path(), 'utf8');
  assert.ok(bytes.startsWith('\uFEFF'), 'the CSV starts with a byte order mark');
  const text = bytes.slice(1);
  const lines = text.trimEnd().split('\r\n');
  assert.equal(lines.length - 1, all.total, 'the CSV has one line for each record that matches');
  assert.ok(lines[0].startsWith('"decision_id","uid"'));
  assert.ok(text.includes(`"'${reason.replaceAll('"', '""')}"`), 'a reason that starts with = gets a quote in front');
  assert.equal(/(^|,)"[=+@]/m.test(text), false, 'no cell starts like a formula');
  await hist.getByText(/Saved adip-decisions\.csv with \d+ records\./).waitFor();
  const [json] = await Promise.all([page.waitForEvent('download'), hist.getByRole('button', { name: 'JSON' }).click()]);
  assert.equal(JSON.parse(readFileSync(await json.path(), 'utf8')).length, all.total);

  // --- reports
  await hist.getByRole('button', { name: 'Reports' }).click();
  await page.waitForURL(/tab=reports/);
  const charts = hist.locator('.hx-chart');
  await until(async () => (await charts.count()) === 7, 'seven charts');
  for (const chart of await charts.all()) {
    const caption = await chart.locator('figcaption').innerText();
    assert.match(caption, /n = \d+|n is under each name/, 'every chart states n');
  }
  assert.ok((await hist.innerText()).includes('Times are set by the simulation'));
  await hist.locator('.hx-tiles').getByText(String(all.total), { exact: true }).first().waitFor();
  const firstChart = charts.first();
  await firstChart.getByLabel('Show as table').check();
  await firstChart.locator('table').waitFor();
  assert.equal(await firstChart.locator('.hx-bars').count(), 0);
  await firstChart.getByLabel('Show as table').uncheck();
  const bar = charts.nth(2).locator('.hx-bars li').first();
  await bar.focus();
  await until(async () => (await bar.locator('.hx-tip').evaluate((tip) => getComputedStyle(tip).opacity)) === '1', 'focus shows the tooltip');
  await hist.locator('.hx-filters').getByLabel('Zone').selectOption('north');
  await settled();
  await fits('reports at 1366');
  seen.push(await hist.innerText());
  await shot('reports');

  // --- a narrow window: the table scrolls inside its own box
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dashboard?view=history');
  await until(async () => (await rows.count()) > 0, 'rows at 390');
  await fits('list at 390');
  assert.ok(await hist.locator('.hx-table').evaluate((box) => box.scrollWidth > box.clientWidth), 'the table scrolls inside its box');
  await shot('narrow');

  // --- words
  const everyText = seen.join('\n');
  assert.equal(everyText.match(/\b(optimal|best)\b/i), null, 'no ranking claim except the shortest estimated road time');
  assert.equal(everyText.match(/\bAI decided\b/i), null);
  assert.equal(everyText.match(/\b(NaN|undefined|null)\b/), null, 'no raw value on screen');
  assert.deepEqual(errors, []);
  console.log(`Decision History passed: ${all.total} records, filters, record, export, charts and a narrow window`);
} finally {
  await browser.close();
}
