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
| Last gates run locally (functional 30/30, report, resolve, execution, guided, backend 965, unit 118, lint, build) | commit `83c9481` |

Done:
- P0 baseline: lint, unit tests (69), build and the Presenter lifecycle walk all reproduced on `842ac7d`.
  Functional end-to-end was 27/29, the same two failures CI showed.
- P1a: both end-to-end failures fixed. Functional end-to-end is 30/30 (one new check added).
  - Wheel zoom over a marker never reached the camera (markers are HTML overlays beside the canvas).
    Fixed by `components/ops/useForwardBeaconWheel.ts`.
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

## Known gaps carried forward

- A resolved incident has no reachable detail view. After a resolve the inspector moves to the next open
  incident, so PR #76's "Resolved: overrides are closed" and "Units released on resolve" copy is never shown.
  `resolve.mjs` now asserts only that the incident leaves the open queue. P6 (Decision History) must show the
  resolved incident with its units, reason and audit entry, and `resolve.mjs` must assert it again.
- `route.mjs` is skipped by CI (no `JEVCITY_OSRM_URL` secret) and needs an OSRM server, so it has not been run on
  this branch. Only its tab selector was fixed. It still selects the incident with `.context-incident`, which
  no longer exists in the frontend layout (use `.hud-panel .cursor-pointer` like `resolve.mjs`), and its route
  panel text may have moved. Port and run it once an OSRM server is available.
- PR #76 contract items still open (owners in the plan): `services/api.ts` 422/409/404 messages, new fields on
  `Resource` and `FeedAdvisory`, `OverrideModal` length cap, provenance chips and the Feeds drawer (P4);
  plain-English copy for the service-area hold and unit-type substitution, and the stale footer line in
  `GuidedCity.tsx` and the "LIVE" label in `ops/OpsTopBar.tsx` (P5).

Next, in order:
- P3 DECIDED (2026-12-21): the owner rejected a redesign mockup and said to keep the UI design Zarghuna Farman made and
  continue with that design. Do NOT restyle or restructure the layout. The sidebar already has Command Center,
  Presenter and Decision History, and the Command Center already has a 2D | 3D toggle. Finish the work inside it:
- P4 (inside the current design) PR #76 contract items in the existing screens: API error messages, feeds visible in
  simulation mode with provenance labels, resolved-incident handling, Command Center fitting 1366x768 without a page scroll.
- P5 plain-English wording for holds and substitutions, remove stale or misleading copy (footer "inferred incidents", "LIVE"
  label in simulation mode), keep raw evidence one click away.
- P6 a resolved incident gets a reachable detail view in Decision History, and `resolve.mjs` asserts it again.
- P7 only small, safe 3D polish inside the current look (no new assets unless licensed and documented).
- P8 verification: end-to-end scripts for the new navigation, screenshots at 1366x768 and 390 px,
  reviews, QA log, `gh pr checks 68` green on the exact pushed SHA.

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
  uv run uvicorn jevcity.api.app:app --host 127.0.0.1 --port 8210      # ~30 s to load models

# browser end-to-end (separate package; first run needs `npx playwright install chromium`)
cd dashboard/e2e && BASE=http://127.0.0.1:8210 THROWAWAY_MOCK_BASE=http://127.0.0.1:8210 \
  OUT=./browser-evidence node functional.mjs
```

Run the end-to-end scripts one at a time. After PR #76 is merged in, also run `resolve.mjs` and `route.mjs`.
Do not wait for the transient `arrived` stage in scripts: it lasts one tick and the UI never shows it.
