# ADIP / JevCity — continuation and verification handoff
**Active pilot:** The operator target is the React Civic Command Center. Worktree `/tmp/adip-civic-pilot`, branch `pilot/civic-main`, based on current remote `main` at `49740b6`. Integrates the published Civic preview `96c327a` and retains main's provider-backed Operations routing. The separate preview checkout and its unpublished edits are untouched.

**Verified pilot:** Local commit `c2cd9c1`, based on `49740b6`, adds Civic report review, audit verification, read-only server enforcement, and a separate offline rehearsal. Passed 676 model-free backend tests, 52 dashboard tests, the production build, 65 Civic replay checks, and pilot Chromium checks at 390, 768, and 1440 px including API outage recovery and real OSRM (2,267.3 m, 288.7 s). Dependency audits passed. Evidence: `/tmp/adip-civic-evidence`; see `CIVIC_PILOT.md` for startup and CI checks. Next: configure an authenticated private staging host and approved provider access, run the live-provider gate and frozen native C4, and test durable audit recovery with the pilot operator. No remote release or dispatch integration.

**Remote cleanup:** Removed eight archive refs and two merged refs. Verified that `main`, `codex/jevcity-civic`, `frontend`, and `fix/live-feed-verification` remain. Deleted tip references are retained locally for recovery.

**Recovery and private staging:** Enable `JEVCITY_RECOVER_SESSION=1` with a durable audit path. Audit writes and the checkpoint commit together. Mac-local fixture staging runs at `127.0.0.1:18358` with state under `~/.local/state/adip-civic-staging`. Authenticated restart and backup restore preserved both fixture incidents and the chain. Evidence: `recovery-s_ce9be0/result.json`. Proxy shutdown stops the backend and retains the database and backup.
**Live staging and C4:** Authenticated local staging at `127.0.0.1:18359` serves live feeds and mock LayA advice. Open-Meteo, USGS, and GDACS passed with zero matching records. ReliefWeb is unconfigured. Native fine-tuning of the English candidate produced 0.5952 accuracy and 0.1100 ECE on the same 84 frozen fixtures across two deterministic runs. Strict C4 failed the 0.70 accuracy gate. Backend regression passed 691 tests. See [the checkpoint and C4 evidence](LAYA_FINETUNE.md). Next action: retain mock staging advice and evaluate any future authorized candidate against frozen C4. Shared staging access remains unverified.
**Research observation and demo:** Labeling and model tuning are deferred pending a supervisor-reviewed rubric. The [professor briefing](PILOT_REPORT_OBSERVATION.md) records the C4 failure. Authenticated restart, backup restore, and browser evidence is under `~/.local/state/adip-civic-verification.RT1E7V/recovery-9ypu7pt2`. The [backend evidence walkthrough](CIVIC_PILOT.md#backend-evidence-walkthrough) traces one fixture decision through policy, allocation, routing, and audit, then verifies recovery. Both actual local OSRM and no-provider paths passed. Next action: rehearse the walkthrough with the professor-facing evidence beside Civic. Keep staging on mock advice.
**Snapshot:** 15 December 2026. Recheck remote state and verify any historical test result against the commit being reviewed.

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
JEVCITY_FEED_MODE=mock JEVCITY_AUDIT_PATH=:memory: JEVCITY_RATE_LIMIT=0 uv run --locked --python 3.13 uvicorn jevcity.api.app:app --host 127.0.0.1 --port 8200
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
JEVCITY_FEED_MODE=live JEVCITY_AUDIT_PATH=:memory: uv run --locked --python 3.13 uvicorn jevcity.api.app:app --host 127.0.0.1 --port 8200
```
Inspect GET /api/feeds, POST /api/feeds/refresh, GET /api/dashboard, decisions and GET /api/audit/verify. Show provenance and timestamps. Use a labeled recorded real-event replay when the live regional feed is quiet (capture and validate a real event first; do not relabel mock data as recorded). Show incident, validation, severity/confidence, LayA advice, deterministic safety decision, resource allocation, route and audit. Units/availability/movement are simulated; station coordinates static. Real operational Rescue 1122 access and GPS are not available. Native model inference requires Apple Silicon unless separately ported and validated. Do not claim production emergency readiness.

## 7. Definition of done

- [ ] Resolve GDELT or replace with a verified free source; all enabled live adapters return valid data or valid empty responses, errors/staleness explicit.
- [ ] Complete all control and both-dashboard end-to-end coverage, including real OSRM connection and route drawing, plus failure paths.
- [ ] Report fresh C4 accuracy and calibration; improve model on held-out evidence without weakening thresholds. If failing, disclose research limitation and retain human-review guardrails.
- [ ] Run lint, locked builds, full regressions, portable matrix, native model, live feeds, browser and security. Preserve logs/artifacts. Review diff and no conflicts.
- [ ] Merge only verified PRs with user authorization; fetch new main SHA and repeat whole flow from main. Confirm no new failures; update this handoff and final IEEE report/walkthrough with reproducible evidence.

For Claude Code and Codex: read this file first, inspect current PR and CI before editing, continue from the first unresolved item. Use small reviewable commits; never restart or erase previous work. The baseline and test counts above are dated evidence, not an instruction to assert success.
