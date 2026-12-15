import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const base = process.env.BASE ?? 'http://127.0.0.1:4179';
const output = process.env.OUT ?? await mkdtemp(path.join(os.tmpdir(), 'jevcity-civic-'));
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
const checks = [];

async function run(name, options) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const errors = [];
  const unexpectedNetwork = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(base).origin && !url.pathname.startsWith('/api/')) return route.continue();
    unexpectedNetwork.push(url.href);
    return route.abort();
  });
  const button = (label) => page.getByRole('button', { name: label, exact: true });
  const tab = (label) => page.getByRole('tab', { name: label, exact: true });
  const status = (label) => page.getByRole('status').filter({ hasText: label });
  const step = async (count) => { for (let i = 0; i < count; i++) await button('Step').click(); };
  const screenshot = (label, fullPage = false) => page.screenshot({ path: path.join(output, `${name}-${label}.png`), fullPage });
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const check = (label, value) => {
    checks.push({ name, label, passed: Boolean(value) });
    console.log(`${value ? 'PASS' : 'FAIL'} ${name} · ${label}`);
    assert.ok(value, label);
  };

  try {
    await page.goto(base + '/');
    await page.getByRole('link', { name: /Launch Command Center/ }).first().waitFor({ state: 'attached' });
    check('landing retains the network illustration', await page.locator('.hero-art .city-svg').count() === 1);
    if (name === 'mobile') {
      const menu = page.locator('.landing-menu-toggle');
      await menu.click();
    }
    await page.getByRole('link', { name: /Launch Command Center/ }).first().click();
    await page.getByRole('heading', { name: 'Incident command' }).waitFor();
    check('launch opens offline Simulation', await tab('Simulation').getAttribute('aria-selected') === 'true');
    await page.getByRole('link', { name: 'JevCity home' }).click();
    await page.waitForURL(base + '/');
    check('brand returns to the landing page', true);
    if (name === 'desktop') await screenshot('landing');
    await page.goto(base + '/dashboard');
    await status('Ready to play').waitFor();
    check('initial layout fits the viewport', await noOverflow());
    check('playback starts at 1×', await page.getByLabel('Playback speed').inputValue() === '1');

    await button('Zoom in').click();
    await button('Zoom out').click();
    await button('Reset map zoom').click();
    await page.getByLabel('Playback speed').selectOption('2');
    await button('Play').click();
    await page.getByRole('button', { name: /Select report 1/ }).waitFor();
    await button('Pause').click();
    await status('Paused').waitFor();
    const pausedCount = await page.locator('.civic-timeline .civic-chip').innerText();
    await page.waitForTimeout(550);
    check('pause stops stage progression', pausedCount === await page.locator('.civic-timeline .civic-chip').innerText());
    await page.getByRole('button', { name: /Select report 1/ }).click();
    check('marker selects report and opens its queue', await tab('Incident map').getAttribute('aria-selected') === 'true' && await page.getByRole('button', { name: /Report 1 ·/ }).getAttribute('aria-pressed') === 'true');
    await tab('Incident map').focus();
    await page.keyboard.press('ArrowRight');
    check('arrow keys select the next tab with visible focus', await tab('Priority').getAttribute('aria-selected') === 'true' && await tab('Priority').evaluate((node) => node === document.activeElement && getComputedStyle(node).outlineStyle === 'solid'));
    check('tab change preserves playback position', pausedCount === await page.locator('.civic-timeline .civic-chip').innerText());
    await button('Resume').click();
    await status('Running').waitFor();
    await button('Reset simulation').click();
    await status('Ready to play').waitFor();
    await page.waitForTimeout(450);
    check('reset cancels pending progression', (await page.locator('.civic-timeline .civic-chip').innerText()).startsWith('0 /'));
    await button('Audit & checks').click();
    check('reset clears local audit records', await page.getByText(/No records yet/).isVisible() && await button('Export JSON').isDisabled());
    await page.keyboard.press('Escape');
    await tab('Simulation').click();
    await step(5);
    await page.getByRole('button', { name: /Guardrail/ }).click();
    check('guardrail step exposes evidence', (await page.locator('.civic-stage-detail').innerText()).includes('two independent supporting signals'));
    await tab('Priority').click();
    check('priority distinguishes proposed CRITICAL from final HIGH', (await page.locator('.civic-proposal').innerText()).includes('CRITICAL') && (await page.locator('.civic-decision-line').innerText()).includes('HIGH'));
    if (name === 'desktop') await screenshot('priority');
    await tab('Resources').click();
    await button('Open what-if preview').click();
    const preview = page.getByRole('dialog', { name: 'What-if preview' });
    await preview.getByLabel('Disable A-01', { exact: false }).check();
    check('isolated preview swaps A-01 for A-02', /Baseline[\s\S]*Unit\s*·\s*A-01[\s\S]*Preview[\s\S]*Unit\s*·\s*A-02/i.test(await preview.locator('.civic-compare').innerText()));
    await preview.getByLabel('Disable A-02', { exact: false }).check();
    check('removing all eligible ambulances holds the preview', await preview.getByText('Held for review', { exact: true }).count() === 1);
    check('drawer fits viewport', await noOverflow());
    await page.keyboard.press('Escape');
    check('closing drawer restores focus', await button('Open what-if preview').evaluate((node) => node === document.activeElement));
    await step(1);
    check('committed run still selects A-01', (await page.getByRole('row').filter({ hasText: 'A-01' }).innerText()).includes('Selected'));
    await tab('Dispatch').click();
    await page.getByText('En route', { exact: true }).waitFor();
    await page.getByTestId('dispatch-route').waitFor();
    const position = await page.getByTestId('map-unit').getAttribute('style');
    await page.getByLabel('Playback speed').selectOption('4');
    await button('Resume').click();
    await page.waitForTimeout(415);
    const during = await page.getByTestId('map-unit').getAttribute('style');
    check(options.reducedMotion === 'reduce' ? 'reduced motion keeps the unit stationary in transit' : 'unit moves along the route during playback', (position === during) === (options.reducedMotion === 'reduce'));
    await status(/^Arrived$/).waitFor();
    check('full arrival keeps a routed unit and shows estimated travel', await page.getByTestId('dispatch-route').count() === 1 && (await page.locator('.civic-inspector').innerText()).includes('Estimated travel time'));
    await tab('Simulation').click();
    await screenshot('arrival', name === 'mobile');

    await button('Audit & checks').click();
    const audit = page.getByRole('dialog', { name: 'Audit & checks' });
    await button('Verify hash chain').click();
    await audit.getByText('7 records verified').waitFor();
    await audit.getByText('7. Arrival').click();
    check('audit entries expand to show hash fields', await audit.locator('details[open]').getByText('SHA-256', { exact: true }).isVisible());
    const downloadEvent = page.waitForEvent('download');
    await button('Export JSON').click();
    const download = await downloadEvent;
    const first = JSON.parse(await readFile(await download.path(), 'utf8'));
    check('JSON exports local chain and its head', first.source === 'local fixture replay' && first.recordCount === 7 && first.head === first.events[6].hash);
    await button('Run demo checks').click();
    await audit.getByText('11 / 11 checks passed').waitFor();
    check('demo checks show all expected and actual results', await audit.getByRole('row').count() === 12);
    await audit.locator('.civic-proof-checks').scrollIntoViewIfNeeded();
    await screenshot('audit');
    await page.keyboard.press('Escape');
    await button('Replay').click();
    await status(/^Arrived$/).waitFor();
    await button('Audit & checks').click();
    const replayExport = page.waitForEvent('download');
    await button('Export JSON').click();
    const replayDownload = await replayExport;
    check('replay exports identical evidence', first.head === JSON.parse(await readFile(await replayDownload.path(), 'utf8')).head);
    await page.keyboard.press('Escape');

    await page.getByLabel('Scenario', { exact: true }).selectOption('conflict');
    await button('Play').click();
    await status('Dispatch blocked').waitFor();
    const reportTwo = page.getByRole('button', { name: /Select report 2/ });
    await reportTwo.click();
    check('second marker and queue point to the conflicting location', await page.getByRole('button', { name: /Report 2 ·/ }).getAttribute('aria-pressed') === 'true' && await page.getByText(/Location conflict ·/).isVisible());
    await tab('Dispatch').click();
    check('conflict ends in a hold without route or unit', (await page.locator('.civic-inspector').innerText()).includes('A human must verify') && await page.getByTestId('dispatch-route').count() === 0 && await page.getByTestId('map-unit').count() === 0);
    await screenshot('hold', name === 'mobile');
    await page.getByLabel('Scenario', { exact: true }).selectOption('exhausted');
    await step(5);
    await status('Dispatch blocked').waitFor();
    check('committed shortage holds dispatch', (await page.locator('.civic-inspector').innerText()).includes('No fixture ambulance is available') && await page.getByTestId('dispatch-route').count() === 0);
    if (name === 'desktop') {
      for (const scenario of ['fire', 'flood', 'traffic']) {
        await page.getByLabel('Scenario', { exact: true }).selectOption(scenario);
        await step(7);
        check(`${scenario} reaches arrival`, await status(/^Arrived$/).isVisible());
      }
    }
    await button('Advanced tools').click();
    check('advanced tools expose both API entry points', await page.getByRole('link', { name: 'Server operations' }).count() === 1 && await page.getByRole('link', { name: 'API decision flow' }).count() === 1);
    await page.keyboard.press('Escape');
    check('final layout fits viewport', await noOverflow());
    check('offline demo made no external or API requests', unexpectedNetwork.length === 0);
    check('no console errors', errors.length === 0);
  } finally {
    await context.close();
  }
}

try {
  const runs = await Promise.allSettled([
    run('desktop', { viewport: { width: 1440, height: 1000 } }),
    run('mobile', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' }),
  ]);
  for (const result of runs) {
    if (result.status === 'rejected') {
      console.error(result.reason);
      process.exitCode = 1;
    }
  }
} finally {
  await browser.close();
  await writeFile(path.join(output, 'results.json'), JSON.stringify(checks, null, 2));
  console.log(`Artifacts: ${output}`);
}
