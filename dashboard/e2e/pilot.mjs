import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = process.env.BASE ?? 'http://127.0.0.1:18352';
const output = process.env.OUT ?? '/tmp/adip-civic-pilot-browser';
const expectRoadRoute = process.env.PILOT_EXPECT_ROAD_ROUTE === '1';
const credentialsPath = process.env.PILOT_HTTP_CREDENTIALS_FILE;
const httpCredentials = credentialsPath ? {
  ...JSON.parse(await readFile(credentialsPath, 'utf8')), origin: new URL(base).origin,
} : undefined;
const tile = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aj0AAAAASUVORK5CYII=', 'base64');
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
try {
  for (const width of [390, 768, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 920 }, reducedMotion: 'reduce', httpCredentials });
    try {
      await context.route('https://tile.openstreetmap.org/**', route => route.fulfill({ contentType: 'image/png', body: tile }));
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      const errors = [];
      const mutations = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => {
        if (request.url().startsWith(`${base}/api/`) && request.method() !== 'GET') mutations.push(request.method());
      });
      await page.goto(`${base}/dashboard`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('link', { name: 'Open incident review' }).click();
      await page.getByRole('heading', { name: 'Incident review' }).waitFor();
      const queue = page.getByRole('button', { name: /flood.*south/i });
      await queue.focus();
      await page.keyboard.press('Enter');
      assert.equal(await queue.getAttribute('aria-pressed'), 'true');
      for (const label of ['Open-Meteo', 'Inferred from an external observation', 'Observed', 'Retrieved']) {
        await page.getByText(label, { exact: true }).waitFor();
      }
      for (const label of ['Severity classification', 'LayA advice', 'Deterministic policy', 'Assigned units']) {
        await page.getByRole('heading', { name: label, exact: true }).waitFor();
      }
      await page.getByRole('button', { name: 'Verify server audit chain' }).click();
      await page.getByRole('status').filter({ hasText: /Chain intact/ }).waitFor();
      await page.locator('.leaflet-marker-icon [title^="inc-feed-weather"]').waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.equal((await page.request.post(`${base}/api/simulation/start`, { data: {} })).status(), 403);
      assert.deepEqual(mutations, []);
      assert.deepEqual(errors, []);
      await page.screenshot({ path: join(output, `pilot-${width}.png`), fullPage: true });
      const synthetic = page.getByRole('button', { name: /fire.*north/i });
      await synthetic.click();
      assert.equal(await synthetic.getAttribute('aria-pressed'), 'true');
      await page.getByText('Simulation', { exact: true }).waitFor();
      assert.equal(await page.getByText('Open-Meteo', { exact: true }).count(), 0);
      const road = page.getByRole('status').filter({ hasText: 'Fastest estimated road routes' });
      if (expectRoadRoute) {
        await road.getByText(/fire-cnt-02:.*km.*estimated min/).waitFor();
        await page.locator('.leaflet-overlay-pane path[stroke="#22d3ee"]').waitFor();
        const preview = await (await page.request.get(`${base}/api/incidents/inc-00001/routes/fire-cnt-02`)).json();
        assert.equal(preview.provider, 'OSRM');
        assert.equal(preview.geometry.type, 'LineString');
        assert.ok(preview.geometry.coordinates.length > 2 && preview.distance_m > 0 && preview.duration_s > 0);
        await page.screenshot({ path: join(output, `pilot-route-${width}.png`), fullPage: true });
      } else {
        await road.getByText(/Road routing provider is not configured/).waitFor();
        assert.equal(await page.locator('.leaflet-overlay-pane path[stroke="#22d3ee"]').count(), 0);
      }
      const dashboardSnapshot = '**/api/dashboard?*';
      await page.route(dashboardSnapshot, route => route.fulfill({ status: 503, json: { detail: 'fixture outage' } }));
      await page.getByRole('button', { name: 'Refresh reports' }).click();
      await page.getByRole('status').filter({ hasText: /Server disconnected/ }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Verify server audit chain' }).isDisabled(), true);
      await page.getByText('Map and routing are unavailable while disconnected.').waitFor();
      await page.unroute(dashboardSnapshot);
      await page.getByRole('button', { name: 'Refresh reports' }).click();
      await page.getByRole('status').filter({ hasText: /Server connected/ }).waitFor();
      await page.getByRole('link', { name: 'Return to rehearsal' }).click();
      await page.getByText(/Offline simulation/).first().waitFor();
      console.log(`PASS ${width}px · source, decisions, audit, map, read-only, outage recovery, rehearsal`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
