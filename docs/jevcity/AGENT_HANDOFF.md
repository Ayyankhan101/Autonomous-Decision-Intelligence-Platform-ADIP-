# ADIP / JevCity — continuation and verification handoff
**Frontend branch (`frontend`, PR #68):** resume from [FRONTEND_RESUME.md](FRONTEND_RESUME.md). The snapshot below covers the backend and verification work, not the frontend finish.

**Snapshot:** 15 December 2026. Recheck the PR head and acceptance results before merging.

**Active worktree:** `/tmp/adip-pr71-codex`, branch `resume/pr71-verification`. Integration commit `9c5f1b4` includes `origin/main` at `49740b6`. The verified candidate SHA is recorded in the PR checks.
**New evidence:** `/tmp/adip-pr71-resume`. Local results: 697 backend tests, 47 dashboard tests, 17 Civic Nova JS tests, 64/64 Chromium functional checks with no console errors, 429 or 5xx, and passing report, feed-status and Civic Nova scenarios. The application drew a 4,260.5 m OSRM route with a 561.5 s estimate. The backend geometry and metrics matched the self-hosted provider. Python and dashboard dependency audits passed. The live probe got HTTP 200 from weather, seismic, GDACS, EONET and flood forecast. GDELT returned 429 twice; ReliefWeb was unconfigured.
**Merge blockers:** C4 remains failed (0.5674 accuracy, 0.3196 ECE, 84 samples, deterministic, median 293 ms locally). GDELT is still rate limited. **Next:** finish the candidate regression, push the existing PR branch and verify its exact SHA. Keep the PR open while either mandatory gate fails.

## 1. Repository state and merge policy

- Repository: `Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-`.
- Verified application baseline on main: `0bbb1b01396c425fc1715f1e6c5de432462edfc5` (PR #70 merged). This includes OSRM route previews, map highlighting and guide controls, portable backend testing.
- [PR #71](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/71), branch `fix/live-feed-verification`, tested head `904385d6c17cae27c27acedcfd24a8b681dfad7a`: draft, no reported merge conflict, NOT merged. Includes automatic feed-to-decision processing, stable IDs/deduplication, advisory separation, weather interval handling, public context adapters, Python 3.13 native MLX fix and Chromium CI.
- PR #68 (Frontend) is open with merge conflicts; do not merge without review and explicit resolution.
- User authorizes merging verified, conflict-free work. Do not override branch protections or bypass failed checks. Never mark an unconfigured feed as passed. Do not lower research gates to make CI green.
- Local checkout may be divergent or dirty. Use a new worktree, preserve other agents' work, and avoid destructive reset or force push.

## 2. Verified evidence on PR #71 (not yet main)

[CI run 49317412362](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/actions/runs/49317412362), [dependency security run 49317412518](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/actions/runs/49317412518).

| Check | Result |
|---|---|
| Model-free pytest | 685 passed, 7 deselected |
| Portable Linux, Windows, macOS | 394 passed, 1 skipped, 4 deselected on each |
| React unit tests | 42 passed |
| Browser E2E | 63/63 passed; 126 API responses HTTP 200; no console errors, 429 or 5xx during browser run |
| Native Apple Silicon | 4 model tests and 3 live smoke tests passed using Python 3.13 |
| Native checkpoint C4 scientific quality | FAILED: accuracy 0.5674 (required >=0.70), ECE 0.3196 (required <=0.15); warning-only in CI, not a successful accuracy gate |
| Dependency security | Passed |
| Live source probe | FAILED because GDELT returned HTTP 429 |

Browser evidence: [job 151755017086](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/actions/runs/49317412362/job/151755017086). Native evidence: [job 151755829767](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/actions/runs/49317412362/job/151755829767). Feed evidence: [job 151755017729](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/actions/runs/49317412362/job/151755017729). Download artifacts through Actions. Browser checks cover the real built React app and local API in mock incident mode, guide, navigation, decision stages, 3D zoom/clustering, override, audit chain, mobile and design themes. They do NOT establish every control, live OSRM connectivity, Civic Nova browser behavior or real-world deployment.

## 3. Live data source status

The probe called real upstream endpoints, not fixtures. Open-Meteo weather HTTP 200, one snapshot; USGS HTTP 200, 39 global earthquake records; GDACS HTTP 200, 32 alerts; NASA EONET HTTP 200, zero regional hazards; Open-Meteo Flood HTTP 200, three forecast days. GDELT HTTP 429 (rate limited), ReliefWeb not configured (optional approved appname). No qualifying local incident from the weather/USGS/GDACS observation run. Zero matches is healthy when a valid response is returned.

Next: inspect GDELT rate limits, implement bounded retries honoring Retry-After and provider minimum polling interval, cache with explicit age, and avoid retry storms. If unreliable, choose a documented free replacement and validate it using real HTTP, fixtures, and end-to-end tests. Do not silently swallow 429, invent records or bypass quotas. News and forecasts are advisory context; require human verification before creating an incident. ReliefWeb requires approved RELIEFWEB_APPNAME, NASA FIRMS keyed API requires MAP_KEY; public downloads are a possible alternative but have not been integrated or tested. NHMP/PDMA automation and Rescue 1122 dispatch access remain unverified.

## 4. Resume commands (macOS/Linux shell; use equivalent PowerShell environment variables on Windows)

From the correct repository, check local state first:
```sh
git status -sb
git fetch origin --prune
git log -1 origin/main
gh pr view 71 --json state,mergeable,headRefOid,statusCheckRollup
gh pr checks 71
git worktree add -b resume/adip-verification ../adip-verification origin/fix/live-feed-verification
cd ../adip-verification
uv sync --locked --python 3.13
uv run --locked --python 3.13 ruff check .
uv run --locked --python 3.13 pytest -q
uv run --locked --python 3.13 pytest -q tests/jevcity tests/test_gates.py
uv run --locked --python 3.13 python evals/eval_ml.py
uv run --locked --python 3.13 python -m tools.check_live_feeds
(cd dashboard && pnpm install --frozen-lockfile && pnpm run lint && pnpm run test && pnpm run build)
node --test evidence_workbench/tests/js/ui-core.test.cjs
```
The live probe exists on PR #71, not the earlier main baseline. If PR #71 has been merged, use origin/main as the worktree source instead. If the worktree or branch already exists, reuse it after checking status rather than recreating. Follow the currently checked-out workflow and lockfile. On Apple Silicon only, run:
```sh
uv run --locked --python 3.13 pytest -q -m "model and not laya_live"
uv run --locked --python 3.13 pytest -q -m laya_live
```
Inspect freshly generated eval JSON and C4 thresholds; portable sklearn evaluation is not MLX checkpoint evidence. Synthetic held-out scores are not real-world validation.

## 5. Full browser and routing verification

Use an isolated test instance, never reset a user's active service or production audit database. Build dashboard first. In separate terminals:
```sh
JEVCITY_FEED_MODE=mock JEVCITY_AUDIT_PATH=:memory: JEVCITY_RATE_LIMIT=0 uv run --locked --python 3.13 uvicorn jevcity.api.app:app --no-proxy-headers --host 127.0.0.1 --port 8200
```
```sh
cd dashboard/e2e
npm ci
npx playwright install chromium
BASE=http://127.0.0.1:8200 OUT=./browser-evidence npm test
```
Review functional.json, screenshots, console errors and API responses. CI already runs this on PR #71. Extend test coverage for report submission (success closes modal, error preserves it), start/pause/resume/reset/refresh, mode controls, incident selection, all actionable controls (including disabled-state and negative paths), route refresh/fit, and actual API outcomes. Test both React JevCity and separate v5 Civic Nova workbench. Do not confuse 3D simulated paths with provider route geometry.

For real road routing use a controlled OSRM deployment with OpenStreetMap Pakistan data, e.g. self-hosted OSRM; configure JEVCITY_OSRM_URL. Do not default to a public demo server or send private coordinates to an unapproved provider. Use synthetic/public test coordinates, confirm a real OSRM route response includes valid LineString, positive duration and distance. Start isolated JevCity with that URL, submit a deterministic test incident, ensure a suitable unit is assigned, request GET /api/incidents/{incident_id}/routes/{resource_id}, confirm fastest returned alternative, inspect map polyline, distance, estimated time, Refresh routes and Fit routes on map. Check outage/no route/missing coordinates/no assignment handling. Save provider/backend evidence and browser screenshots. This is NOT yet verified. Optimal means minimum estimated time among returned alternatives, not live congestion, actual GPS or globally optimized fleet assignment.

## 6. Live mode and presentation flow

```sh
JEVCITY_FEED_MODE=live JEVCITY_AUDIT_PATH=:memory: uv run --locked --python 3.13 uvicorn jevcity.api.app:app --no-proxy-headers --host 127.0.0.1 --port 8200
```
Inspect GET /api/feeds, POST /api/feeds/refresh, GET /api/dashboard, decisions and GET /api/audit/verify. Show provenance and timestamps. Use a labeled recorded real-event replay when the live regional feed is quiet (capture and validate a real event first; do not relabel mock data as recorded). Show incident, validation, severity/confidence, LayA advice, deterministic safety decision, resource allocation, route and audit. Units/availability/movement are simulated; station coordinates static. Real operational Rescue 1122 access and GPS are not available. Native model inference requires Apple Silicon unless separately ported and validated. Do not claim production emergency readiness.

## 7. Definition of done

- [ ] Resolve GDELT or replace with a verified free source; all enabled live adapters return valid data or valid empty responses, errors/staleness explicit.
- [ ] Complete all control and both-dashboard end-to-end coverage, including real OSRM connection and route drawing, plus failure paths.
- [ ] Report fresh C4 accuracy and calibration; improve model on held-out evidence without weakening thresholds. If failing, disclose research limitation and retain human-review guardrails.
- [ ] Run lint, locked builds, full regressions, portable matrix, native model, live feeds, browser and security. Preserve logs/artifacts. Review diff and no conflicts.
- [ ] Merge only verified PRs with user authorization; fetch new main SHA and repeat whole flow from main. Confirm no new failures; update this handoff and final IEEE report/walkthrough with reproducible evidence.

For Claude Code and Codex: read this file first, inspect current PR and CI before editing, continue from the first unresolved item. Use small reviewable commits; never restart or erase previous work. The baseline and test counts above are dated evidence, not an instruction to assert success.
