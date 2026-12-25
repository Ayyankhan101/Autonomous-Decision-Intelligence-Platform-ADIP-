// Rate-limit soak: the real dashboard polling the real API at the default 180 req/min guard.
//
//   BASE      API/dashboard origin        (default http://127.0.0.1:8200)
//   SOAK_MS   duration in ms              (default 330000 = 5.5 min)
//   OUT       where soak.json goes        (default <os tmp>/jevcity-e2e)
//
// Passes (exit 0) only if there is no HTTP 429 and the UNREACHABLE banner never shows.
// Start the simulation first so there is live data to poll.
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8200';
const OUT = process.env.OUT ?? path.join(os.tmpdir(), 'jevcity-e2e');
const DURATION_MS = Number(process.env.SOAK_MS ?? 330_000);
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
const t0 = Date.now();
const perMinute = []; // minute index -> { total, byStatus }
const statuses = new Map();
page.on('response', (r) => {
  if (!r.url().includes('/api/')) return;
  const m = Math.floor((Date.now() - t0) / 60_000);
  perMinute[m] ??= { total: 0, byStatus: {} };
  perMinute[m].total++;
  perMinute[m].byStatus[r.status()] = (perMinute[m].byStatus[r.status()] ?? 0) + 1;
  statuses.set(r.status(), (statuses.get(r.status()) ?? 0) + 1);
});
await page.goto(BASE + '/dashboard', { waitUntil: 'networkidle' });

let unreachableSamples = 0;
let samples = 0;
while (Date.now() - t0 < DURATION_MS) {
  await page.waitForTimeout(5000);
  samples++;
  if ((await page.getByText(/UNREACHABLE/i).count()) > 0) unreachableSamples++;
}
await browser.close();

const result = {
  seconds: Math.round((Date.now() - t0) / 1000),
  statuses: Object.fromEntries(statuses),
  perMinute,
  unreachableSamples,
  samples,
};
fs.writeFileSync(path.join(OUT, 'soak.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result));
const ok = (statuses.get(200) ?? 0) > 1 && !statuses.has(429) && unreachableSamples === 0;
console.log(ok ? 'PASS: no 429, never unreachable' : 'FAIL: see statuses/unreachableSamples');
process.exit(ok ? 0 : 1);
