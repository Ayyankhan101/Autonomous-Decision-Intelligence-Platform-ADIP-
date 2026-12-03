// Rebuild report.pdf from report.md: pandoc (GitHub-flavoured markdown -> HTML), then Chromium
// print-to-PDF. Needs `pandoc` on PATH and Playwright's Chromium (see README.md in this folder).
//
//   npm run report-pdf        (from dashboard/e2e)
//
// Overwrites <repo>/report.pdf. report.md is the source of truth; edit it, then rerun.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, '..', '..');
const md = path.join(REPO, 'report.md');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'report-pdf-'));
const html = path.join(work, 'report.html');
const css = path.join(work, 'style.html');
const title = fs.readFileSync(md, 'utf8').split('\n').find((l) => l.startsWith('# '))?.slice(2).trim() ?? 'Report';

fs.writeFileSync(
  css,
  `<style>
  @page { size: A4; margin: 18mm 16mm; }
  body { font: 11pt/1.5 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #1a1a1a; max-width: none; }
  h1 { font-size: 22pt; margin: 0 0 4pt; border-bottom: 2px solid #222; padding-bottom: 6pt; }
  h2 { font-size: 15pt; margin-top: 20pt; border-bottom: 1px solid #ccc; padding-bottom: 3pt; break-after: avoid; }
  h3 { font-size: 12pt; margin-top: 14pt; break-after: avoid; }
  code { font: 9.5pt ui-monospace, Menlo, monospace; background: #f3f3f3; padding: 1pt 3pt; border-radius: 3px; }
  pre { background: #f6f6f6; border: 1px solid #ddd; border-radius: 4px; padding: 8pt; overflow-x: auto; break-inside: avoid; }
  pre code { background: none; padding: 0; }
  table { border-collapse: collapse; width: 100%; margin: 8pt 0; font-size: 9.5pt; break-inside: avoid; }
  th, td { border: 1px solid #bbb; padding: 4pt 6pt; text-align: left; vertical-align: top; }
  th { background: #eee; }
  hr { border: 0; border-top: 1px solid #ccc; margin: 12pt 0; }
  blockquote { margin: 8pt 0; padding: 4pt 10pt; border-left: 3px solid #999; color: #444; }
  li { margin: 2pt 0; }
</style>`,
);

execFileSync('pandoc', [md, '-f', 'gfm', '-t', 'html5', '-s', '--metadata', `pagetitle=${title}`, '-H', css, '-o', html]);

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
await page.goto('file://' + html, { waitUntil: 'load' });
const out = path.join(REPO, 'report.pdf');
await page.pdf({ path: out, format: 'A4', printBackground: true, margin: { top: '18mm', bottom: '18mm', left: '16mm', right: '16mm' } });
await browser.close();
fs.rmSync(work, { recursive: true, force: true });
console.log('wrote', out);
