// Read-only browser smoke for the production map and fallback paths.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.BASE ?? 'http://127.0.0.1:8200';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  await page.goto(base + '/dashboard');
  const canvas = page.getByTestId('dispatch-scene').locator('canvas');
  await canvas.waitFor();
  await page.waitForFunction(() => document.querySelector('canvas')?.getContext('webgl2')?.getExtension('WEBGL_lose_context'));
  const rows = page.locator('.context-incident');
  if (await rows.count() > 1) {
    const row = rows.nth(1);
    await row.click();
    const id = await row.locator('.context-incident-copy strong').evaluate(el => el.firstChild.textContent);
    assert.ok(id);
    await page.locator('.selected-incident-title').filter({ hasText: id }).waitFor();
  }
  await canvas.evaluate(el => el.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
  await page.locator('.leaflet-container').waitFor();
  await page.getByText(/3D unavailable/).waitFor();
  console.log('3D context loss recovered in 2D');

  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type === 'webgl2' ? null : original.call(this, type, ...args);
    };
  });
  await page.reload();
  await page.getByText(/3D unavailable/).waitFor();
  await page.locator('.leaflet-container').waitFor();
  assert.equal(await canvas.count(), 0);
  console.log('WebGL unavailable at startup recovered in 2D');
} finally {
  await browser.close();
}
