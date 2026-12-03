# Dashboard browser checks

Headless-Chromium checks for the **built** dashboard, served by the JevCity API. They are
kept in their own package so Playwright never enters the dashboard bundle or its lockfile.

## One-time setup

```bash
cd dashboard/e2e
npm install
npx playwright install chromium
```

`build_report_pdf.mjs` additionally needs [`pandoc`](https://pandoc.org) on your `PATH`.

## Run

From the repo root, build the dashboard and start a **throwaway** API (the functional test
resets the simulation and signs a human override, so keep it away from your real audit log):

```bash
(cd dashboard && pnpm build)
JEVCITY_AUDIT_PATH=/tmp/e2e-audit.db uv run uvicorn jevcity.api.app:app --port 8200
```

Then, in another terminal:

```bash
cd dashboard/e2e
npm test            # functional.mjs: 21 checks, exit code 1 on any failure
npm run soak        # soak.mjs: 5.5 min at the default 60 req/min limit; fails on any 429
```

Useful variables: `BASE` (default `http://127.0.0.1:8200`), `OUT` (screenshots and JSON,
default `<os tmp>/jevcity-e2e`), `SOAK_MS` (soak duration).

## What `npm test` covers

- Dashboard loads with no UNREACHABLE banner.
- City Ops loads with a LIVE pill; wheel zoom reaches the store (cluster markers appear when
  zoomed out and disappear when zoomed in); the `+`/`-` buttons change the view.
- An override started from City Ops opens the global modal, and afterwards the API reports
  `OVERRIDE_ACTIVE` as the latest decision and the incident leaves the guardrail bell list.
- The Audit tab renders one panel and *Verify chain* reports `CHAIN INTACT`.
- What-If hides the reserved `close_road` scenario.
- No console errors, no HTTP 429, no 5xx.

## Rebuilding `report.pdf`

```bash
npm run report-pdf
```

Regenerates `report.pdf` at the repo root from `report.md`.
