# Frontend finish: resume notes (PR #68, branch `frontend`)

Read this first when resuming the "UX Consolidation and Simulation Recovery" work.
Update the "State" section after every green phase.

## Rules that do not change

1. Nothing is merged into `main` or `develop`. No `gh pr merge`. `develop` does not exist on the
   remote. PR #68 (this branch) and PR #76 (`feat/live-mode-hardening`) stay open.
2. All work happens on `frontend`, the branch PR #68 was opened from.
3. Never force-push, never `git reset --hard`, never `git checkout -B` on this branch.
4. Before each push, confirm nobody else moved the branch. Run `git fetch origin`, then
   `git log --oneline HEAD..origin/frontend` must print nothing, and
   `gh api repos/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/branches/frontend --jq .commit.sha`
   must equal `git rev-parse origin/frontend`. If commits you did not make appear, stop and ask.
   Zarghuna Farman also pushes to this branch.
5. Backend behavior is preserved: LAYA proposes, the policy guardrail decides, audit and human
   review stay. Do not bypass policy or human review to make a demo look better.
6. Honesty rules from `FOCUSED_DEMO_SCOPE.md` apply to every screen: provenance on every field,
   simulation never mixed silently with live, feeds never create incidents, a route is provider
   geometry only, unit availability is labelled simulated.
7. Do not stage pnpm lockfile churn: pnpm 11 drops the `cross-spawn` pin from
   `dashboard/pnpm-lock.yaml`. Use `npx pnpm@10` (matches CI) and keep the lockfile unchanged.

## State

| Item | Value |
|---|---|
| Restore point (tag, pushed) | `frontend-before-ux-consolidation` at `842ac7d` |
| Head before this work | `842ac7d` (27 commits ahead of `main`, which is `a67ac7d`) |
| Work commits on top of the restore point | `git log --oneline 842ac7d..HEAD` |
| Last gates run locally (functional 39/39, report, resolve, execution, guided, unit 127, lint, build; backend 965 at the merge, untouched since) | the commit that carries this line (see `git log -1 -- docs/jevcity/FRONTEND_RESUME.md`) |

Done:
- P0 baseline: lint, unit tests (69), build and the Presenter lifecycle walk all reproduced on `842ac7d`.
  Functional end-to-end was 27/29, the same two failures CI showed.
- P1a: both end-to-end failures fixed. Functional end-to-end is 30/30 (one new check added).
  - Wheel zoom over a marker never reached the camera (markers are HTML overlays beside the canvas).
    Fixed by `components/ops/useForwardBeaconWheel.ts` (removed later: the camera controls now listen on the element that
    holds both the canvas and the labels).
  - Leaflet 1.9 timer fired after `map.remove()` (`_leaflet_pos` error) when switching 2D to 3D
    inside 250 ms. Fixed by `lib/leafletGuard*.ts` plus a non-animated incident frame.

- P1b: every story scenario now starts from a clean session in simulation mode (`lib/presenterStart.ts`,
  unit tested). The Presenter says plainly when a session cannot move vehicles. `execution.mjs` gained a
  dirty-session to human-review check.
- CI finding on `a990198`: `functional.mjs` passed 30/30 on CI, but the browser job still failed because
  `report.mjs` and `route.mjs` waited for the removed `command` tab. CI never reached `report.mjs`
  before, because `functional.mjs` failed first. Fixed in `b385165`. Expect more stale scripts to surface
  as the navigation changes; run the same sequence CI runs (`npm test`, then `test:report`).

- P2: `feat/live-mode-hardening` (PR #76) merged INTO `frontend` (merge commit `83c9481`; the PR #76 branch and
  `main` are untouched). Interactions fixed: `execution.py` imported a centroid table PR #76 moved
  (`jevcity.geo.ZONE_CENTROIDS`); `test_unreachable` used lat/lon 0,0 which the new service-area guardrail now
  holds for human review; resolving an incident did not reconcile the execution engine, so a paused run kept
  showing a vehicle for a closed incident (the resolve route now calls `execution.sync()`, with a test).
  Backend: ruff clean, 965 tests pass. Dashboard: 118 unit tests pass. `resolve.mjs` was ported to the new layout.
- CI note: "Live external feed probe" failed once on `b2f946f` and passed on the previous push. GDACS and EONET
  returned no HTTP status and GDELT returned 429, so it is external-network noise, not a code change. Re-check it
  before calling a push green.

- Decision (2026-12-21): the owner reviewed a redesign mockup and rejected it. Keep Zarghuna Farman's UI design and
  finish inside it. No layout restyle. Everything below is a fix inside the existing screens.
- Decision (2026-12-24): the owner approved a new product mockup and asked for its integration, without the What-if
  page. This replaces the "no layout restyle" rule above. See
  [PRODUCT_UI.md](PRODUCT_UI.md). It was built on `feat/product-ui`, on top of `frontend` (PR #68).
- Finish pass inside the existing design (commits `bd0a29e` onward):
  - API error text: a 422 `detail` list is turned into readable text (`lib/apiError.ts`, tested) instead of `[object Object]`.
  - Honest labels: the 3D status pill reads SIMULATION in mock mode (was LIVE); the Presenter footer no longer
    says feeds create incidents; the footer shows the real host, not a hardcoded `PORT 8200`.
  - PR #76 types added (`Resource.availability_source`, `FeedAdvisory.incident_inferred`/`location`,
    `UnitReview.type_substitution`). The unit review shows the backend's type-substitution sentence.
  - Presenter caption and 3D inspector lead with the reason a person must act on (`lib/primaryReason.ts`, tested):
    the service-area sentence, not the first reason in check order.
  - Theme: every native `<progress>` now uses one cyan to indigo bar (`index.css`); form controls take the cyan accent.
    Measured, not assumed: in the default theme no screen has a light-background panel, and the 3D HUD uses the
    same font and navy family. The global rules live in `@layer base` so Tailwind utilities still win (an
    unlayered rule had turned the override dialog's amber and red warning checkboxes cyan; checked in the browser).
    The City Ops light theme toggle (`ops-theme-toggle`) was removed at the owner's request, together with its saved
    preference: City Ops is always dark, and a `jevcity-ops-theme` value already saved in a browser is ignored.
    The separate Daylight lighting choice for the 3D scene is unchanged. `THEMES.light` in `opsTheme.ts` is now
    unused data, left in place because `opsTheme.test.ts` covers it.
  - Menus: Escape closes the Command Center menus; the More popover closes on an outside click; the Simulation
    Director stays open on map clicks because "Place incident" needs one (`hooks/useDismissOpenMenus.ts`).
  - Override dialog: `role="dialog"`, a label, Escape to close, labelled close button. The Escape hook has to sit
    above the component's early return; putting it below crashed the dialog and only the browser run caught it
    (lint does not check hook order here).
  - Command Center fits 1366x768 with no page scroll (it was 27 px over). New check in `functional.mjs`.
  - Resolved incident is partly reachable: Decision History, Decision explorer, shows "Resolved: overrides are
    closed" and no override button, and `resolve.mjs` asserts the sentence. It does NOT show the released units, the
    reason or the audit entry (`GovernanceCenter.tsx` does not use `dispatchView`). That part is still open.
    Later, on `feat/product-ui`: `GovernanceCenter.tsx` and the Decision explorer are removed. The record page of
    Decision History and the decision trace of Trust & Audit replace them, and the page called Command Center here
    is City Operations (see [PRODUCT_UI.md](PRODUCT_UI.md)).
  - Status pill: SIMULATION in mock mode, LIVE FEEDS in live mode (units and clock stay simulated), CONNECTED when
    unknown. Map titles say "City monitoring". The minimap had a tag that said MAP, not LIVE; it was removed
    on 27 December 2026.
  - Dialogs: the override and resolve dialogs now stack above the Command Center menus (`z-[1000]`; the menus sit
    at `z-index: 600`). The override dialog has no focus trap or focus return, so it is not marked `aria-modal`.
    `ResolveIncidentModal` has both.

## Known gaps carried forward

- `route.mjs` is skipped by CI (no `JEVCITY_OSRM_URL` secret) and needs an OSRM server, so it has not been run on
  this branch. Only its tab selector was fixed. It still selects the incident with `.context-incident`, which
  no longer exists in the frontend layout (use `.hud-panel .cursor-pointer` like `resolve.mjs`), and its route
  panel text may have moved. Port and run it once an OSRM server is available.
- PR #76 contract items still open: provenance chips and a Feeds panel that is visible in simulation mode
  (the feeds endpoint returns no feeds in mock mode, so there is nothing to show there yet); the "report from this
  advisory" prefill (no backend field exists).
- Mobile (390 px): no sideways scroll, but the Command Center and Presenter stack into a long page (about 1500 px).
  Not reworked.
- 3D visual quality (vehicle models, density, lighting) is unchanged. Any new GLB asset must be licensed and
  documented in `docs/jevcity/ASSET_LICENSES.md`; none was added.

Next, in order (all inside the existing design):
- Confirm `gh pr checks 68` on the head SHA. The live feed probe is external and flaky; the browser job must be green.
- Optional polish: Feeds visibility in simulation mode with provenance labels; mobile layout; 3D visual quality.
- Verification still to do: before and after screenshots of Decision History and 3D for the final report;
  reviews (`review`, `reviewer`, `ecc:react-reviewer`, `ecc:silent-failure-hunter`); `QA.md` entry; stale lines in
  `AGENT_HANDOFF.md`; port and run `route.mjs` once an OSRM server exists.
- Rules still apply: no merge into `develop` or `main`, pre-push guard, never force-push.

## Presenter diagnosis (measured on `842ac7d`)

- A fresh start with scenario 0 works: the incident is auto-approved, a vehicle travels a visible route
  and the incident resolves. No console errors. The 3D frame loop is not frozen.
- Scenarios 1 and 2 and an unchecked "Start a fresh session" reuse a dirty session. Source-veracity
  penalties persist for the whole session (`jevcity/ingestion/trust.py`) and only
  `engine.reset_session()` clears them, so a later normal report can be held for human review. That is
  correct policy behavior, but it reads as "the simulation is broken".
- Vehicle journeys are opt-in and every reset turns them off. They exist only in mock feed mode;
  live or station fleets show no vehicles and the UI does not say why.
- Planned fix: a clean-start path for every story scenario (mock only, with a confirm when anything is
  open), an explicit "simulate response" action in the Command Center, plain wording when journeys are
  unsupported, and no policy bypass.

## Commands

```
# worktree used for this work (main checkout is left alone)
cd /Users/mac/projects/ADIP-frontend-finish

# dashboard gates (pnpm 10, same as CI)
cd dashboard && npx pnpm@10 install --frozen-lockfile
npx pnpm@10 run lint && npx pnpm@10 run test && npx pnpm@10 run build

# throwaway backend on its own port and in-memory audit DB (never use :8200, it may be someone's live demo)
JEVCITY_FEED_MODE=mock JEVCITY_AUDIT_PATH=:memory: JEVCITY_RATE_LIMIT=0 \
  uv run uvicorn jevcity.api.app:app --no-proxy-headers --host 127.0.0.1 --port 8210      # ~30 s to load models

# browser end-to-end (separate package; first run needs `npx playwright install chromium`)
cd dashboard/e2e && BASE=http://127.0.0.1:8210 THROWAWAY_MOCK_BASE=http://127.0.0.1:8210 \
  OUT=./browser-evidence node functional.mjs
```

Run the end-to-end scripts one at a time. After PR #76 is merged in, also run `resolve.mjs` and `route.mjs`.
Do not wait for the transient `arrived` stage in scripts: it lasts one tick and the UI never shows it.
