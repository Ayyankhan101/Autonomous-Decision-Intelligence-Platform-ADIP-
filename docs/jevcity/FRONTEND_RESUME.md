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
| Last gates run locally (functional 30/30, report, execution, guided, unit 81/81, lint, build) | commit `b385165` |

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

Next, in order:
- P2 merge `feat/live-mode-hardening` INTO `frontend` (never the reverse), reconcile `/resolve` with the
  execution engine, replace hard-coded `inc-0000` ids in the end-to-end scripts.
- P3 one design checkpoint with the user (Command Center and Presenter at 1366x768).
- P4 Command Center: merge Dashboard and City Operations into one map-first view with a 2D | 3D toggle.
- P5 Presenter as a watchable simulation; plain-English captions with raw evidence on demand.
- P6 Decision History: decisions, oversight and audit in one flow, deep link by incident id.
- P7 3D visual quality: neighborhood scale, lighting, vehicles (licensed assets only, documented).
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
