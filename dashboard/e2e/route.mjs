// Requires a disposable mock JevCity API configured with a local OSRM service.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const base = process.env.BASE ?? 'http://127.0.0.1:18201';
const out = process.env.OUT ?? '/tmp/adip-osrm';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
try {
  const seed = { session_seed: 1, scenario_seed: 1 };
  const reset = await page.request.post(`${base}/api/simulation/reset`, { data: seed });
  assert.equal(reset.status(), 200);
  const start = await page.request.post(`${base}/api/simulation/start`, { data: seed });
  assert.equal(start.status(), 200);
  const report = await page.request.post(`${base}/api/simulation/incident`, {
    data: { incident_type: 'fire', zone: 'north', severity: 'severe', multi_report: false },
  });
  assert.equal(report.status(), 200);
  // Ids continue across restarts (seeded from the audit log), so read the id instead of assuming inc-00001.
  const incidentId = (await report.json()).incident_id;
  assert.match(incidentId, /^inc-\d{5,}$/);
  // Which fire truck is nearest depends on the road data, so read the assigned unit instead of assuming fire-01.
  const reported = await (await page.request.get(`${base}/api/incidents/${incidentId}`)).json();
  const unit = reported.latest_decision.assigned_resource_ids[0];
  assert.ok(unit, 'the fire was assigned a unit');
  await page.goto(`${base}/dashboard?mode=operations`, { waitUntil: 'networkidle' });
  await page.locator('[data-active-tab="operations"]').waitFor();
  const guide = page.getByRole('button', { name: 'Hide guide' });
  if (await guide.isVisible()) await guide.click();
  const incident = page.locator('.context-incident').filter({ hasText: incidentId });
  await incident.click();
  const panel = page.getByRole('status').filter({ hasText: 'Fastest estimated road routes' });
  await panel.getByText(new RegExp(`${unit}:.*km.*estimated min`)).waitFor({ timeout: 20000 });
  const response = await (await page.request.get(`${base}/api/incidents/${incidentId}/routes/${unit}`)).json();
  assert.equal(response.status, 'ok');
  assert.equal(response.geometry.type, 'LineString');
  assert.ok(response.geometry.coordinates.length > 2 && response.distance_m > 0 && response.duration_s > 0);
  assert.ok(await page.locator('path[stroke="#22d3ee"]').count() > 0);
  await page.getByRole('button', { name: 'Fit routes on map' }).click();
  const refreshed = page.waitForResponse(r => r.url().endsWith(`/api/incidents/${incidentId}/routes/${unit}`) && r.status() === 200);
  await page.getByRole('button', { name: 'Refresh routes' }).click();
  assert.equal((await (await refreshed).json()).status, 'ok');
  await page.waitForTimeout(1500); // Let Leaflet finish the fit animation before evidence capture.
  await mkdir(out, { recursive: true });
  await page.screenshot({ path: join(out, 'dashboard-route.png'), fullPage: true });
  console.log(`OSRM route drawn: ${response.distance_m} m, ${response.duration_s} s`);
} finally {
  await browser.close();
}
