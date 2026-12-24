// Browser check for "Resolve incident": report -> operator dispatch -> resolve in the UI -> unit freed.
// Needs a disposable JevCity API with a built dashboard (see README). With JEVCITY_LAYA_MODE=live and
// an OSRM router this is the live flow; with mock Laya it still exercises the resolve path.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const base = process.env.BASE ?? 'http://127.0.0.1:18201';
const out = process.env.OUT ?? '/tmp/adip-resolve';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const api = async (path, init) => {
  const res = init ? await page.request.post(`${base}${path}`, { data: init }) : await page.request.get(`${base}${path}`);
  return { status: res.status(), body: await res.json() };
};
const unitStatus = async (id) => {
  const { body } = await api('/api/resources');
  return (body.resources ?? body).find((r) => r.resource_id === id)?.status;
};
try {
  const state = (await api('/api/state')).body;
  console.log(`laya_mode=${state.laya_mode} feed_mode=${state.feed_mode}`);

  // 1. Manual report with a position. Live Laya is expected to hold it for a human.
  const report = await api('/api/simulation/incident', {
    incident_type: 'fire', zone: 'north', severity: 'severe', lat: 34.0151, lon: 71.5249,
  });
  assert.equal(report.status, 200);
  const incidentId = report.body.incident_id;
  const first = (await api(`/api/decisions/${report.body.decision_ids[0]}`)).body;
  console.log(`report: ${incidentId} state=${first.state} units=${JSON.stringify(first.assigned_resource_ids)}`);

  // 2. If the guardrail held it, the operator dispatches a unit (audited override).
  let unit = first.assigned_resource_ids[0];
  if (!unit) {
    const dispatch = await api('/api/overrides', {
      operator_id: 'op-e2e', decision_id: first.decision_id, override_type: 'ASSIGN_RESOURCES',
      reason: 'e2e: operator confirms dispatch', impact_ack: true, context_code: 'SCENE_REPORT',
    });
    assert.equal(dispatch.status, 200, JSON.stringify(dispatch.body));
    const decision = (await api(`/api/decisions/${dispatch.body.decision_id}`)).body;
    unit = decision.assigned_resource_ids[0];
  }
  assert.ok(unit, 'a unit was assigned');
  assert.notEqual(await unitStatus(unit), 'available', 'unit is busy before resolve');
  const route = (await api(`/api/incidents/${incidentId}/routes/${unit}`)).body;
  console.log(`dispatched ${unit}; route status=${route.status}`);

  // 3. Resolve it through the dialog.
  await page.goto(`${base}/dashboard?mode=operations`, { waitUntil: 'networkidle' });
  await page.locator('[data-active-tab="operations"]').waitFor();
  const row = page.locator('.queue button').filter({ hasText: incidentId });
  await row.first().click();
  const now = page.getByRole('region', { name: 'What happens now' });
  await now.waitFor();
  await mkdir(out, { recursive: true });
  await page.screenshot({ path: join(out, '1-before-resolve.png'), fullPage: true });
  await now.getByRole('button', { name: 'Close incident' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  const submit = dialog.getByRole('button', { name: /^resolve/i });
  await dialog.getByLabel(/reason/i).fill('');
  assert.equal(await submit.isDisabled(), true, 'Resolve is disabled while the reason is empty');
  await dialog.getByLabel(/reason/i).fill('e2e: units confirmed back at station');
  assert.equal(await submit.isDisabled(), false, 'Resolve is enabled once the reason is filled');
  await page.screenshot({ path: join(out, '2-dialog.png'), fullPage: true });
  const posted = page.waitForResponse((r) => r.url().endsWith(`/api/incidents/${incidentId}/resolve`) && r.request().method() === 'POST');
  await submit.click();
  const res = await posted;
  assert.equal(res.status(), 200);
  assert.deepEqual((await res.json()).released_resource_ids, [unit]);
  await dialog.waitFor({ state: 'detached' });
  await page.getByRole('status').filter({ hasText: `Incident ${incidentId} resolved` }).waitFor({ timeout: 10000 });
  await page.screenshot({ path: join(out, '3-after-resolve.png'), fullPage: true });

  // 3b. The open case now says it is closed and why, it leaves the open queue, and Decision History
  // still shows it as closed.
  await now.getByRole('heading', { name: 'Closed' }).waitFor({ timeout: 10000 });
  await now.getByText('e2e: units confirmed back at station').waitFor();
  assert.equal(await now.getByRole('button', { name: /send|change decision|close/i }).count(), 0, 'a closed case offers no action');
  await page.getByRole('button', { name: 'All incidents' }).click();
  await page.locator('.side-tabs').waitFor();
  assert.equal(await row.count(), 0, 'the closed incident left the open queue');
  await page.screenshot({ path: join(out, '4-queue-after-resolve.png'), fullPage: true });
  await page.locator('.app-sidebar').getByRole('button', { name: /Decision History/i }).click();
  await page.getByRole('button', { name: 'Decision explorer' }).click();
  const picker = page.locator('.gov-explorer-select select');
  const optionValue = await picker.locator('option').filter({ hasText: incidentId }).first().getAttribute('value');
  await picker.selectOption(optionValue);
  await page.getByText('Resolved: overrides are closed.').first().waitFor({ timeout: 5000 });
  assert.equal(await page.getByRole('button', { name: /human override flow/i }).count(), 0, 'no override entry point on a resolved incident');
  await page.screenshot({ path: join(out, '5-decision-history-resolved.png'), fullPage: true });

  // 4. The server agrees: incident resolved, unit free, audit chain intact.
  assert.equal(await unitStatus(unit), 'available', 'unit is free after resolve');
  const detail = (await api(`/api/incidents/${incidentId}`)).body;
  assert.match(JSON.stringify(detail), /"lifecycle":\s*"resolved"/);
  const again = await api(`/api/incidents/${incidentId}/resolve`, { operator_id: 'op-e2e', reason: 'second try' });
  assert.equal(again.status, 409, 'resolving twice is refused');
  assert.equal((await api('/api/audit/verify')).body.ok, true, 'audit chain verifies');
  assert.deepEqual(errors, [], 'no uncaught page errors');
  console.log(`OK: ${incidentId} resolved in the UI, ${unit} released, audit chain intact`);
} finally {
  await browser.close();
}
