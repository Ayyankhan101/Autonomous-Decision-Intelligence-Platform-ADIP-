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
npm test            # functional.mjs: exit code 1 on any failure
npm run test:report # report failure/success and pause, resume, refresh, reset
npm run soak        # soak.mjs: 5.5 min at the default 60 req/min limit; fails on any 429
```

Useful variables: `BASE` (default `http://127.0.0.1:8200`), `OUT` (screenshots and JSON,
default `<os tmp>/jevcity-e2e`), `SOAK_MS` (soak duration).

The separate Civic Nova smoke test needs its own disposable workbench session.
It injects a simulated incident and writes session evidence in that checkout:

```bash
uv run python -m evidence_workbench.v4.app --mode mock --port 18213
# In another terminal, from dashboard/e2e:
npm run test:civic
```

`CIVIC_BASE` overrides the default `http://127.0.0.1:18213`. This smoke test
covers navigation, guide, filtering, theme, presentation mode and incident
submission; it does not cover every workbench control or real road routing.

`npm run test:route` checks the map polyline, fit and refresh controls against a
disposable JevCity instance at `BASE` (default port 18201) configured with an
approved OSRM service. It resets the simulation and reports a severe north-zone
fire to exercise the route for `fire-01`. The screenshot is saved in `OUT`
(default `/tmp/adip-osrm`). The CI browser job runs this check when the
`JEVCITY_OSRM_URL` Actions secret is configured.

`npm run test:resolve` checks the "Resolve incident" flow against a disposable instance
at `BASE`: report a fire, let the guardrail hold it (live Laya) or assign it, dispatch a
unit as an operator if needed, resolve the incident in the dialog, then check the unit is
available again, a second resolve returns 409 and the audit chain verifies. It reads the
incident id from the API, so it works on an audit log that already holds incidents.

## What `npm test` covers

- The Dashboard loads with no UNREACHABLE banner and lists the case that waits for a person.
- The Dashboard, City Operations and the 3D view fit 1366x768 without a page scroll.
- City Operations: search, the case panel and its sections, the Approve button, keyboard focus on
  the way back to the list, and a new report that opens its own case.
- The 3D view: the status pill follows the backend's feed mode; wheel zoom reaches the store (cluster
  markers appear when zoomed out and disappear when zoomed in); the `+`/`-` buttons change the view.
- An override started from the 3D view opens the global modal, and afterwards the API reports
  `OVERRIDE_ACTIVE` as the latest decision and the incident leaves the guardrail bell list.
- Trust & Audit renders one audit panel and *Verify chain* reports `CHAIN INTACT`.
- No console errors, no HTTP 429, no 5xx.

## Rebuilding `report.pdf`

```bash
npm run report-pdf
```

Regenerates `report.pdf` at the repo root from `report.md`.
