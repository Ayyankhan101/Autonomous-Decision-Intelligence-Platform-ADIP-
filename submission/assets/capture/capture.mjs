// Takes the ten report pictures and the silent demo clip of the JevCity dashboard, in light mode,
// from a RUNNING throwaway server in mock mode (see README.md in this folder).
//
//   node capture.mjs            pictures, then the clip
//   node capture.mjs shots      pictures only
//   node capture.mjs clip       clip only (needs ffmpeg and ffprobe)
//
// Env: BASE (default http://127.0.0.1:18260), OUT (default: the parent folder of this script).
//
// It only drives the real UI and the public API of that server. It never edits page content or CSS.
// The caption bar of the clip is added afterwards by ffmpeg, below the page. The script RESETS the
// simulation of that server before each part, so never point it at a server whose data you want to keep.
import { chromium, request } from '../../../dashboard/e2e/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, rename, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const base = process.env.BASE ?? 'http://127.0.0.1:18260';
const out = process.env.OUT ?? join(here, '..');
const what = process.argv[2] ?? 'all';
assert.notEqual(new URL(base).port, '8200', 'Port 8200 is a real app. Use a throwaway server.');
assert.ok(['all', 'shots', 'clip'].includes(what), 'Use: all, shots or clip');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ARGS = ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']; // WebGL for the 3D pages
const problems = []; // console errors and HTTP >= 400, listed at the end
const scratch = []; // temporary folders, removed at the end
const browser = await chromium.launch({ headless: true, args: ARGS });
const api = await request.newContext({ baseURL: base });

// ---------------------------------------------------------------- server

const get = async (path) => {
  const res = await api.get(path);
  assert.ok(res.ok(), `GET ${path} -> ${res.status()}`);
  return res.json();
};
const post = async (path, data = {}) => {
  const res = await api.post(path, { data });
  assert.ok(res.ok(), `POST ${path} -> ${res.status()} ${await res.text()}`);
  return res.json();
};
const execution = async () => (await get('/api/dashboard?include_execution=true')).execution;
const report = async (body) => (await post('/api/simulation/incident', body)).incident_id;

// Places on the offline street graph of the simulation (all lie on streets).
const FIRE_CENTRAL = { lat: 34.0102105, lon: 71.5818 }; // 1.3 km by road from the central fire truck
const JUNCTION_WEST = { lat: 34.0165263, lon: 71.4998947 }; // a junction in the west zone
const FIRE_NORTH = { lat: 34.0325, lon: 71.5679 };
const KARACHI = { lat: 24.8607, lon: 67.0011 }; // far outside the service area of the simulation

async function checkServer() {
  const health = await get('/api/health');
  assert.equal(health.status, 'ok');
  const state = await get('/api/state');
  assert.equal(state.laya_mode, 'mock', 'The captions say that Laya is in mock mode');
  assert.equal(state.feed_mode, 'mock', 'The captions say that the data is simulated');
}

/** A new, empty, running session. Simulated travel on at the given speed (1 = 12 m/s on the clock). */
async function freshSession(speed) {
  await post('/api/simulation/reset');
  await post('/api/simulation/resume');
  await post('/api/simulation/execution', { speed });
  const state = await get('/api/state');
  assert.equal(state.incident_count, 0);
  assert.equal(state.running, true);
}

async function movingUnit(incidentId) {
  for (let i = 0; i < 20; i++) {
    const unit = (await execution()).units.find((u) => u.incident_id === incidentId);
    if (unit && ['dispatched', 'travelling'].includes(unit.phase) && unit.route.length > 1) return unit;
    await sleep(500);
  }
  assert.fail(`No unit travels to ${incidentId}`);
}

const decisionOf = async (incidentId) =>
  (await get('/api/decisions')).decisions.findLast((d) => d.incident_id === incidentId && !d.override);

// ---------------------------------------------------------------- page helpers

function watch(page) {
  page.on('pageerror', (e) => problems.push(`pageerror: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${r.request().method()} ${r.url()}`); });
}
async function newPage(context) {
  const page = await context.newPage();
  watch(page);
  page.on('dialog', (d) => d.accept()); // the Presenter asks with window.confirm before it starts a session
  return page;
}
const goto = async (page, query) => {
  await page.goto(`${base}/dashboard?${query}`, { waitUntil: 'domcontentloaded' });
  await page.locator('#root > *').first().waitFor();
};
const park = (page) => page.mouse.move(300, 4); // no hover, no tooltip, no sidebar change in the picture
const WAITING = /Loading the|Checking every record|Waiting for the backend|Connecting|Try again/;
/** No loading text, no error banner, no open tooltip. */
async function clean(page, label) {
  await park(page);
  await page.waitForTimeout(400);
  const body = await page.locator('body').innerText();
  assert.doesNotMatch(body, WAITING, `${label}: a loading or error text is on screen`);
  assert.equal(await page.locator('[role="alert"]:visible').count(), 0, `${label}: an alert is on screen`);
  assert.equal(await page.locator('[role="tooltip"]:visible').count(), 0, `${label}: a tooltip is open`);
}
const png = async (path) => {
  const b = await readFile(path);
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
};
const shots = [];
async function snap(page, name, clip) {
  await clean(page, name);
  const path = join(out, `${name}.png`);
  await page.screenshot({ path, ...(clip && { clip }) });
  const size = await png(path);
  shots.push(`${name}.png ${size}`);
  console.log(`shot ${name}.png ${size}`);
}
/** The box of an element, in page coordinates, with some margin. */
async function box(locator, pad = 0) {
  const b = await locator.boundingBox();
  assert.ok(b, 'element has no box');
  return { x: Math.max(b.x - pad, 0), y: Math.max(b.y - pad, 0), width: b.width + 2 * pad, height: b.height + 2 * pad };
}
const openCase = async (page, id) => {
  await page.locator(`[data-case="${id}"]`).click();
  await page.locator('aside.side h2').waitFor();
  await page.waitForTimeout(2500); // the map flies to the place and the tiles load
};
/** The pixel of a map point, from one loaded tile of the Leaflet map (Web Mercator). */
async function pixelOf(page, { lat, lon }) {
  return page.evaluate(([la, lo]) => {
    const tile = [...document.querySelectorAll('.leaflet-tile-loaded')].find((t) => /\/(\d+)\/(\d+)\/(\d+)\.png/.test(t.src));
    const [, z, x, y] = tile.src.match(/\/(\d+)\/(\d+)\/(\d+)\.png/).map(Number);
    const r = tile.getBoundingClientRect();
    const n = 2 ** z;
    const tx = ((lo + 180) / 360) * n;
    const ty = ((1 - Math.asinh(Math.tan((la * Math.PI) / 180)) / Math.PI) / 2) * n;
    return { x: r.left + (tx - x) * r.width, y: r.top + (ty - y) * r.height };
  }, [lat, lon]);
}

// The person who signs, with neutral text.
const OPERATOR = 'Duty operator';
async function fillOverride(dialog, reason) {
  await dialog.locator('input[type="text"]').fill(OPERATOR);
  await dialog.locator('select[required]').selectOption('EXTERNAL_CONTEXT');
  await dialog.locator('textarea').fill(reason);
  // A higher risk tier asks for more: an outside context, and a tick.
  await dialog.page().waitForTimeout(900); // the risk preview answers
  const context = dialog.locator('select').filter({ hasText: 'Select the external context' });
  if (await context.count()) await context.selectOption('SCENE_REPORT');
  for (const tick of await dialog.locator('input[type="checkbox"]').all()) await tick.check();
}

// ---------------------------------------------------------------- the ten pictures

async function takeShots() {
  await mkdir(out, { recursive: true });
  await checkServer();
  // Slow travel (1 = about 100 s for 1.3 km), so that the trips are still under way in the first pictures.
  await freshSession(1);
  const ids = {};
  ids.fire = await report({ incident_type: 'fire', zone: 'central', severity: 'severe', ...FIRE_CENTRAL, source_id: 'station-07', notes: 'Flames visible from a shop.' });
  ids.north = await report({ incident_type: 'fire', zone: 'north', severity: 'severe', ...FIRE_NORTH, source_id: 'operator-01', notes: 'Smoke from a shop.' });
  ids.karachi = await report({ incident_type: 'accident', zone: 'central', severity: 'moderate', ...KARACHI, source_id: 'caller-12', notes: 'A crash on a main road.' });
  console.log('ids', JSON.stringify(ids));
  const fireUnit = await movingUnit(ids.fire);
  await movingUnit(ids.north);
  const karachi = await decisionOf(ids.karachi);
  assert.match(karachi.state, /HOLD_FOR_HUMAN/, `Karachi case is not held: ${karachi.state}`);
  console.log('trip', fireUnit.resource_id, fireUnit.phase, Math.round(fireUnit.remaining_m), 'm left');

  const context = await browser.newContext({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 2, colorScheme: 'light', reducedMotion: 'reduce' });
  const page = await newPage(context);

  // 2. Dashboard
  await goto(page, 'view=dashboard');
  await page.getByText('Needs attention').waitFor();
  await page.waitForTimeout(2500);
  await snap(page, 's-dashboard');
  // A held case with two reports that disagree, for the dialog. It comes after the Dashboard picture, which has room for three cases.
  ids.conflict = await report({ incident_type: 'accident', zone: 'west', severity: 'moderate', ...JUNCTION_WEST, multi_report: true, source_id: 'caller-15' });
  assert.match((await decisionOf(ids.conflict)).state, /HOLD_FOR_HUMAN/, 'The case with two reports is not held');

  // 3. City Operations: a case selected, its route on real streets
  await goto(page, 'view=operations');
  await page.locator(`[data-case="${ids.fire}"]`).waitFor();
  await openCase(page, ids.fire);
  await page.getByRole('heading', { name: /is on the way/ }).waitFor();
  await snap(page, 's-operations');

  // 9. 3D City View: the fire selected, with its smoke and the route of the truck
  await goto(page, 'view=cityops');
  await page.locator(`[data-case="${ids.fire}"]`).waitFor();
  await openCase(page, ids.fire);
  await page.locator('aside.side summary', { hasText: 'Why this recommendation' }).click(); // closed: no sentence is cut at the edge
  await page.locator('button.tools-h[aria-expanded="true"]').click(); // folds the View panel, which would cut a line at its edge
  await page.waitForTimeout(6000); // the scene draws and the camera settles
  await snap(page, 's-city3d');

  // 4. Case panel of a held case. A tall window, so that the panel shows all of it.
  await page.setViewportSize({ width: 1440, height: 1500 });
  await goto(page, 'view=operations');
  await openCase(page, ids.karachi);
  await page.locator('aside.side summary', { hasText: 'AI assessment and policy decision' }).click();
  await page.getByRole('heading', { name: 'Severity classifier' }).first().waitFor();
  await page.locator('aside.side summary', { hasText: 'Policy rules that applied' }).click();
  await page.locator('aside.side summary', { hasText: 'Why this recommendation' }).click(); // closed: the picture stays shorter
  await page.waitForTimeout(600);
  // The panel is as tall as the window. Make the window tall enough for all of the panel, then take the panel.
  const overflow = () => page.locator('aside.side .side-b').evaluate((el) => el.scrollHeight - el.clientHeight);
  const missing = await overflow();
  if (missing > 0) {
    await page.setViewportSize({ width: 1440, height: 1500 + missing + 4 });
    await page.waitForTimeout(800);
  }
  assert.ok((await overflow()) <= 0, 'the case panel still scrolls');
  await snap(page, 's-case', await box(page.locator('aside.side'), 4));

  // 8. The dialog that signs a decision, on the case where the reports disagree. Not sent.
  await page.setViewportSize({ width: 1440, height: 1100 });
  await goto(page, 'view=operations');
  await openCase(page, ids.conflict);
  await page.getByRole('button', { name: 'Approve and send a unit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Apply human override' });
  await dialog.waitFor();
  await fillOverride(dialog, 'Caller confirmed the location');
  assert.equal(await dialog.locator('.mb-4.text-red-300').count(), 0, 'error line in the dialog');
  await snap(page, 's-override', await box(dialog, 24));
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await dialog.waitFor({ state: 'detached' });

  // 1 and 6. Decision trace of the report with Karachi coordinates
  await page.setViewportSize({ width: 1440, height: 810 });
  await goto(page, 'view=audit&tab=trace');
  const picker = page.locator('.trust select').first();
  await picker.waitFor();
  const pick = async () => {
    const option = picker.locator('option', { hasText: new RegExp(`^${karachi.decision_id}:`) });
    await option.waitFor({ state: 'attached' });
    await picker.selectOption({ value: await option.getAttribute('value') });
  };
  await pick();
  await page.getByRole('heading', { name: 'Policy result' }).waitFor();
  await page.waitForTimeout(1200);
  const policyText = await page.locator('ol.trace').innerText();
  assert.match(policyText, /Held for a person/, 'The trace does not say that policy held the case');
  assert.match(policyText, /R-LOCATION-OUTSIDE-SERVICE-AREA/, 'The trace does not name the outside-the-area rule');
  await snap(page, 's-trace');

  // 1. The same, for the paper: only the content card, at most 1000 CSS px wide.
  await page.setViewportSize({ width: 1150, height: 1500 });
  await page.waitForTimeout(800);
  await pick();
  await page.getByRole('heading', { name: 'Policy result' }).waitFor();
  await page.waitForTimeout(800);
  const panel = page.locator('.trust-body section.panel').first();
  const full = await box(panel);
  const resultStep = page.locator('ol.trace > li').filter({ has: page.getByRole('heading', { name: 'Policy result' }) });
  const last = await box(resultStep);
  const next = await box(resultStep.locator('xpath=following-sibling::li[1]'));
  const bottom = Math.min(last.y + last.height + 10, next.y - 4); // after the last line of the step, before the next dot
  const clip = { x: full.x, y: full.y, width: full.width, height: bottom - full.y };
  assert.ok(clip.width <= 1000, `fig-trace is ${clip.width} px wide`);
  await snap(page, 'fig-trace', clip);
  console.log('fig-trace css size', Math.round(clip.width), 'x', Math.round(clip.height));

  // 10. Fairness
  await page.setViewportSize({ width: 1440, height: 810 });
  await goto(page, 'view=audit&tab=fairness');
  await page.getByText('Fairness between zones').waitFor();
  await page.waitForTimeout(1500);
  await snap(page, 's-fairness');

  // 7. Audit chain, after the test on an edited copy
  await goto(page, 'view=audit&tab=chain');
  await page.getByText(/All \d+ records match/).waitFor();
  await page.getByRole('button', { name: 'Test with an edited copy' }).click();
  await page.getByText(/In the copy only/).waitFor();
  await page.waitForTimeout(600);
  await snap(page, 's-chain');

  // 5. Presenter, scenario A, at the Decision step. It starts a new session, so it comes last.
  const presenter = await browser.newContext({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 2, colorScheme: 'light', reducedMotion: 'reduce' });
  const flow = await newPage(presenter);
  await goto(flow, 'view=flow');
  await flow.getByRole('button', { name: /A: Verified emergency/ }).click();
  await flow.locator('.p-bar button', { hasText: /^Report/ }).waitFor();
  await flow.waitForTimeout(2500);
  await flow.locator('.p-bar button', { hasText: /^Decision/ }).click();
  const play = flow.locator('.p-bar .play');
  if ((await play.innerText()).includes('Pause')) await play.click(); // hold the story at this step
  await flow.getByText('Step 5 of 10').waitFor();
  await flow.waitForTimeout(3000);
  await snap(flow, 's-presenter');
  await presenter.close();
  await context.close();
}

// ---------------------------------------------------------------- the clip

const BAR = 34; // height of the caption bar, in pixels
const BAR_BG = '#eef1f5';

/** The caption bar for one text, as a picture of 1440 x BAR pixels. */
async function captionPng(path, text) {
  const context = await browser.newContext({ viewport: { width: 1440, height: BAR }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.setContent(`<body style="margin:0"><div style="box-sizing:border-box;height:${BAR}px;width:1440px;display:flex;align-items:center;padding:0 18px;background:${BAR_BG};border-top:1px solid #c5ccd6;color:#16202c;font:600 17px -apple-system,'Segoe UI',Helvetica,Arial,sans-serif;white-space:nowrap;overflow:hidden"></div></body>`);
  await page.locator('div').evaluate((el, t) => { el.textContent = t; }, text);
  assert.ok(await page.locator('div').evaluate((el) => el.scrollWidth <= el.clientWidth), `Caption is too long for the bar: ${text}`);
  await page.screenshot({ path });
  await context.close();
}

async function takeClip() {
  await mkdir(out, { recursive: true });
  await checkServer();
  await freshSession(4);
  const work = await mkdtemp(join(tmpdir(), 'jevcity-clip-'));
  scratch.push(work);
  const cuts = []; // [start s, end s, text]
  const W = 1440, H = 810 - BAR;
  const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, colorScheme: 'light', recordVideo: { dir: work, size: { width: W, height: H } } });
  const page = await newPage(context);
  const t0 = Date.now();
  const now = () => (Date.now() - t0) / 1000;
  /** Shows a caption for a scene of about `seconds`. The scene's actions run inside; the rest of the time is a pause. */
  async function scene(text, seconds, actions) {
    const start = now();
    await actions?.();
    const spent = now() - start;
    if (spent > seconds) console.warn(`scene "${text.slice(0, 40)}" took ${spent.toFixed(1)} s, planned ${seconds}`);
    await sleep(Math.max(0, (start + seconds - now()) * 1000));
    cuts.push([start, now(), text]);
  }

  await goto(page, 'view=dashboard');
  await page.getByText('Active incidents').waitFor();
  const warm = now(); // the video before this is a blank page
  const nav = (label) => page.locator(`nav[aria-label="Main navigation"] button[aria-label^="${label}"]`).click();

  await scene('Simulated data only. Laya, the AI adviser, runs in mock mode here: a built-in stand-in, not the trained model.', 7);

  let fire;
  await scene('City Operations: a person reports a severe fire on a street in Central (a simulated report).', 19, async () => {
    await nav('City Operations');
    await page.locator('.leaflet-tile-loaded').first().waitFor();
    await page.waitForTimeout(1500);
    await page.getByRole('button', { name: 'Report incident' }).click();
    const form = page.getByRole('dialog');
    await form.waitFor();
    await sleep(1000);
    await form.locator('select').nth(0).selectOption('fire');
    await form.locator('select').nth(1).selectOption('severe');
    await sleep(800);
    await form.getByRole('button', { name: 'Choose on the map' }).click();
    await page.waitForTimeout(1500);
    const at = await pixelOf(page, FIRE_CENTRAL);
    await page.mouse.move(at.x, at.y, { steps: 12 });
    await sleep(600);
    await page.mouse.click(at.x, at.y);
    await form.waitFor();
    await sleep(1500);
    await form.getByRole('button', { name: 'Send report' }).click();
    await page.getByRole('heading', { name: /is on the way/ }).waitFor({ timeout: 15000 });
  });
  fire = (await get('/api/incidents')).incidents.at(-1).incident_id;

  await scene('Policy allows it. A simulated fire truck drives to the place on real streets. Not GPS.', 12, async () => {
    await movingUnit(fire);
    await page.waitForTimeout(500);
  });

  let karachi;
  await scene('A report with Karachi coordinates (24.86, 67.00) arrives through the API. Policy holds it: outside the service area.', 14, async () => {
    karachi = await report({ incident_type: 'accident', zone: 'central', severity: 'moderate', ...KARACHI, source_id: 'caller-12', notes: 'A crash on a main road.' });
    await page.getByRole('button', { name: 'All incidents' }).click();
    await page.locator(`[data-case="${karachi}"]`).waitFor();
    await sleep(1500);
    await page.locator(`[data-case="${karachi}"]`).click();
    await page.locator('aside.side details[open]').getByText(/outside the service area/).first().waitFor();
    await page.waitForTimeout(2000);
  });

  await scene('A person signs a decision on the held case, with a name and a written reason.', 15, async () => {
    await page.getByRole('button', { name: 'Reject and close' }).click();
    const dialog = page.getByRole('dialog', { name: 'Apply human override' });
    await dialog.waitFor();
    await sleep(1200);
    await dialog.locator('input[type="text"]').fill('');
    await dialog.locator('input[type="text"]').pressSequentially(OPERATOR, { delay: 60 });
    await dialog.locator('select[required]').selectOption('EXTERNAL_CONTEXT');
    await dialog.locator('textarea').pressSequentially('Outside the service area, no unit can be sent', { delay: 35 });
    await page.waitForTimeout(900);
    for (const tick of await dialog.locator('input[type="checkbox"]').all()) await tick.check();
    const context2 = dialog.locator('select').filter({ hasText: 'Select the external context' });
    if (await context2.count()) await context2.selectOption('SCENE_REPORT');
    await dialog.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })); // the buttons come into view
    await sleep(1800);
    await dialog.getByRole('button', { name: /Authorize & Sign Override/ }).click();
    await dialog.waitFor({ state: 'detached' });
  });

  await scene('Trust & Audit, Decision trace: report, classifier, Laya, policy checks, policy result, and the person.', 14, async () => {
    await nav('Trust & Audit');
    await page.locator('nav.tabs button', { hasText: 'Decision trace' }).click();
    await page.getByRole('heading', { name: 'Policy result' }).waitFor();
    await sleep(2500);
    await page.evaluate(() => document.querySelector('.trace')?.scrollIntoView({ block: 'start' }));
    await sleep(3000);
    await page.evaluate(() => window.scrollBy({ top: 420, behavior: 'smooth' }));
  });

  await scene('Audit chain: the server recalculates every hash. Then a test on an edited copy shows that an edit is detected.', 15, async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('nav.tabs button', { hasText: 'Audit chain' }).click();
    await page.getByText(/All \d+ records match/).waitFor();
    await sleep(2500);
    await page.getByRole('button', { name: 'Test with an edited copy' }).click();
    await page.getByText(/In the copy only/).waitFor();
  });

  // The last caption says only what the server shows now.
  const finished = (await execution()).events.some((e) => e.incident_id === fire && e.phase === 'resolved');
  const closedByPerson = (await get('/api/decisions')).decisions.some((d) => d.incident_id === karachi && d.override?.override_type === 'DISMISS_INCIDENT');
  assert.ok(closedByPerson, 'The signed decision is not on the record');
  await scene(`Back on the Dashboard: ${finished ? 'the simulated trip has finished' : 'the simulated trip goes on'} and the held case was closed by a person. All data is simulated.`, 6, async () => {
    await nav('Dashboard');
    await page.getByText('Active incidents').waitFor();
  });

  const total = now();
  await context.close(); // writes the video
  const webm = await page.video().path();

  // The caption bar goes under the page picture. One PNG for each caption.
  const inputs = [];
  const chain = [];
  for (const [i, [a, b, text]] of cuts.entries()) {
    const file = join(work, `cap-${i}.png`);
    await captionPng(file, text);
    inputs.push('-loop', '1', '-t', String(Math.ceil(total) + 2), '-i', file);
    cuts[i] = [a - warm, b - warm, text];
  }
  let last = 'v0';
  chain.push(`[0:v]pad=${W}:810:0:0:color=${BAR_BG},setsar=1[v0]`);
  cuts.forEach(([a, b], i) => {
    chain.push(`[${last}][${i + 1}:v]overlay=0:${H}:enable='between(t,${a.toFixed(2)},${(b + 0.05).toFixed(2)})'[v${i + 1}]`);
    last = `v${i + 1}`;
  });
  const target = join(out, 'demo-clip.mp4');
  const tmp = join(work, 'demo-clip.mp4');
  const run = spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', warm.toFixed(2), '-i', webm, ...inputs,
    '-filter_complex', chain.join(';'), '-map', `[${last}]`, '-an', '-t', (total - warm).toFixed(2),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '26', '-pix_fmt', 'yuv420p', '-r', '25', '-movflags', '+faststart', tmp], { encoding: 'utf8' });
  assert.equal(run.status, 0, `ffmpeg failed: ${run.stderr}`);
  await rename(tmp, target).catch(async () => { await writeFile(target, await readFile(tmp)); });
  await rm(work, { recursive: true, force: true });

  const probe = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', target], { encoding: 'utf8' }).stdout);
  const video = probe.streams.find((s) => s.codec_type === 'video');
  const seconds = Number(probe.format.duration);
  const bytes = (await stat(target)).size;
  console.log(`clip demo-clip.mp4 ${video.codec_name} ${video.pix_fmt} ${video.width}x${video.height} ${seconds.toFixed(1)} s ${(bytes / 1e6).toFixed(2)} MB audio streams: ${probe.streams.filter((s) => s.codec_type === 'audio').length}`);
  assert.ok(seconds >= 90 && seconds <= 110, `clip is ${seconds.toFixed(1)} s, wanted 90 to 110`);
  assert.ok(bytes < 8e6, 'clip is over 8 MB');
  assert.equal(probe.streams.some((s) => s.codec_type === 'audio'), false);
}

// ---------------------------------------------------------------- main

try {
  if (what !== 'clip') await takeShots();
  if (what !== 'shots') await takeClip();
} finally {
  const unique = [...new Set(problems)];
  console.log(unique.length ? `console and HTTP problems (${unique.length}):\n${unique.slice(0, 12).join('\n')}` : 'no console or HTTP problems');
  await api.dispose();
  await browser.close();
  for (const dir of scratch) await rm(dir, { recursive: true, force: true });
}
