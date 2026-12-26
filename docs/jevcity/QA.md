# JevCity QA — test-loop findings and known limitations

Black-box + browser QA of the JevCity platform (API on :8200, Command Center
dashboard), run after Phase 6/7 integration. Method: seeded sessions (`42/7`),
payload fuzzing (~40 bad-request probes per loop), full UI sweeps in a real
browser with console monitoring, audit-chain and determinism checks after each
fix. Findings follow the project's rules: functional and data-integrity bugs get
fixed; cosmetic issues are logged but not fixed.

The loop stops after **two consecutive clean passes**.

## Loop log

| Loop | Result | Landed |
|---|---|---|
| 1 | 4 functional/data-integrity findings + 2 cosmetic | **PR #18** (`d6eb707`) |
| 2 | 2 functional findings + 1 cosmetic | **PR #19** (`e4b42f2`) |
| 3 (confirmation 1) | **CLEAN** — fuzz 0/0/0, all fixes hold, 0 console errors | — |
| 4 (confirmation 2) | **CLEAN** — fuzz 0/0/0 under rich state (7 incidents + sybil + second-emergency) | — |
| Post-audit | test hardening + determinism doc | **PR #20** (`b8b404b`) |
| Docs refresh | README graph, QA.md, count corrections | **PR #21** (`dcb276c`) |
| Backlog | 3 cosmetic findings + all known limitations cleared | **PR #22** (`9e003d0`) |
| Status refresh | finding statuses + README PR range updated through PR #22 | **PR #23** (`4cf6a6a`) |
| User-journey walkthrough | full operator journey (vision, overrides, policy, adversarial, resilience); 1 functional + 1 doc finding | **PR #25** |
| Deeper pass | ECO switch, vision live-mode fail-closed, upload/attach idempotency (all clean) + feature: dashboard Vision Runtime control, `vision_mode` state field, test 333→334 | **PR #26** |
| Optimization (tier 1) | suite 19→12.4s (parallel gate/ml selftests + duplicate eval_ml coverage dropped), engine latest-decision index (len-guarded), polling paused on hidden tab | **PR #27** |
| Optimization (tier 2) | combined `GET /api/dashboard` bundle (5→1 request per poll), per-slice signature-skip state updates, test 334→335 | **PR #28** |
| API-semantics sweep (loop 5) | 27-route edge-case sweep (validation, boundaries, friction tiers, what-if isolation, sybil trust, audit chain): 3 fixes — pause now gates inject endpoints (**409**), attach-image checks incident before image (404 order), `POST /api/overrides` returns `OverrideApplyResponse {decision_id, override}` so clients can track override chains; schema `override_apply_response.json` added; test 335→337 | **PR #31** |
| Loop 6 confirmation | doc-only stamp — regression re-probe of all 3 loop-5 fixes (pause 409, attach 404 order, override chain id) plus untested corners (audit pagination bounds, vision cache-mode roundtrip, EQUITY policy reoptimise, second-emergency, all 3 what-if scenarios, final audit chain) all clean; second consecutive clean pass per QA doctrine | **PR #32** |
| Visual realism A (Workstream A) | 4-PR pass: design tokens + JetBrains Mono + full-width layout + status bar (**PR #33**); Leaflet + OSM Peshawar map replacing 5-card grid (**PR #34**); content pass — dev-drawer collapse, Invariant/Phase-4 label strip, fabricated-fallback removal, KPI sparklines/deltas, sim-clock incident age + assigned-unit chips, vision thumbnail via new `GET /api/images/{id}/raw` (route 27→28, FROZEN_ROUTES ledger), chain-connector glyph (**PR #35**); verification: screenshot sweep 1440×900 + 1920×1080 (map full-bleed, legend/attribution, harness collapsed, fonts loaded, no dead space), 0 console errors, pytest 338, tsc/lint/build clean | **PRs #33–#36** |
| Live feeds + Peshawar realism (Workstream B) | 4-PR pass: feed infra + zone config + `GET /api/feeds` + `POST /api/feeds/refresh` (route 28→30, FROZEN_ROUTES ledger) + circuit breaker + 17-test suite (**PR #37**); zone placement + incident/resource `lat`/`lon` (real coords in live mode, zone-centroid + jitter in mock) + PeshawarMap `markerPos()` (**PR #38**); live-mode dashboard affordances — Header wall-clock PKT + LIVE badge + seed hide, ContextStrip (weather/GDACS/ReliefWeb), inject form → "Manual Report", honest labeling note (**PR #39**); E2E verification — recorded fixtures under `datasets/jevcity/feeds/`, FeedManager lifecycle/circuit-break tests, `/api/feeds` shape test, USER_GUIDE live-mode section, ARCHITECTURE feeds diagram (**PR #40**) | **PRs #37–#40** |

**Verdict: QA loops 5 + 6 complete — loop-5 fixes verified, loop-6 confirmation clean (2 consecutive clean passes). Workstream A (visual realism) verified at PR #36. Workstream B (live feeds + Peshawar realism) verified at PR #40 — 360 tests, recorded fixtures, circuit breaker, honest labeling. Deferred by design: C4 checkpoint gap (v2), incident RESOLVED lifecycle (feature work), real GPS telemetry (no source), live traffic API (none free for Pakistan).**

## Findings

| # | Surface | Finding | Severity | Status |
|---|---|---|---|---|
| F-B1 | dashboard | Incident "First seen" + audit timestamps rendered browser-local while header showed UTC — inconsistent clocks | functional (display) | Fixed (PR #18) |
| F-B2 | dashboard | Resource labels show `Flood Response_unit` — JS `.replace('_',' ')` replaces first underscore only (`MapLayer.tsx:253`, `IncidentInspector.tsx:98,356`) | cosmetic | Fixed (PR #22, `replaceAll` at all 5 label sites) |
| F-B3 | dashboard | Override modal had no max-height/scroll — on viewports ≤600 px the submit button sat below the fold with no scrollable ancestor | functional | Fixed (PR #18) |
| F-B4 | dashboard | "Verify Chain Now" appeared covered by sticky header | false alarm | scroll-position artifact, not a bug |
| F-B5 | dashboard | Audit chain view showed the **oldest** 8 entries labeled "last 8 of 19" — `AuditChain.tsx` `slice(-N)` assumed oldest-first while `/api/audit` returns newest-first | functional | Fixed (PR #18) |
| F-B6 | dashboard | "inc-00003 missing" after second-emergency | false alarm | id consumed by F-B7's incomplete rollback |
| F-B7 | engine | What-If `second_emergency` mutated live state then rolled back incompletely: sim clock ticked permanently, incident-id counter consumed (visible id gaps), `second_emergency_fired` left `True`. Violated `live_state_mutated=false` / Invariant 15 | data-integrity | Fixed (PR #18): `sandbox_scope()` context manager snapshots+restores clock, RNG streams, counters, pool, decision/history/validation collections, trust, audit count |
| F-B8 | dashboard | Overridden record shows `Final Decision Source: laya_proposed` while state is `OVERRIDE_ACTIVE` (field copied from original) | cosmetic | Fixed (PR #22, renders `override_active (original: …)`) |
| F-B9 | dashboard | "Incident notes" input (`SimulationControls.tsx:109,364`) accepts and stores `notes` but no UI surface ever displays them | cosmetic | Fixed (PR #22: additive `IncidentRecord.notes` + inspector "Notes:" row; display-only, Invariant 16 unchanged) |
| F-B10 | dashboard + API | Override modal sent `new_priority: CRITICAL` (state default) for **all** override types; server graded the stray priority as a raise, so a `DISMISS` on a life-safety incident was classified `BREAK_GLASS` at apply after the client had validated it as `HIGH` → 422 after client validation passed | functional | Fixed (PR #19): client sends `new_priority` only for `CHANGE_PRIORITY`; server normalizes in `assess_override`/`apply_override`; regression test `test_stray_new_priority_on_non_change_type_is_ignored` |
| F-B11 | engine | `POLICY_POSITION_SWITCHED` audit entry omitted `timestamp` → `log.py` fell back to host wall clock, mixing time bases inside one hash chain (violates "no host wall-clock anywhere") | data-integrity | Fixed (PR #19): entry stamped with `self.simulation.clock.now`; assertion in `test_policy_sandbox.py` |
| F-B12 | dashboard | Override modal stays mounted when closed (`if (!isOpen) return null`) and keeps `reason`/`basis`/`break_glass` state — reopening and submitting resends the previous override payload without re-entry (observed: identical no-op re-override silently applied at LOW tier) | functional | Fixed (PR #25): form state (`reason`, `basis`, acknowledgments, `errorMsg`) reset whenever the modal closes |
| F-B13 | docs | `GUARDRAIL.md`/`QA.md` claimed "a re-override is itself BREAK_GLASS"; `friction.py` grades every override on its own projected impact (no-op `CHANGE_PRIORITY` → LOW) | docs accuracy | Fixed (PR #25): both docs reworded to match `assess()` |

### Designed friction (verified, not bugs)

- A re-override is tier-graded on its own projected impact (no-op `CHANGE_PRIORITY` → LOW; another life-safety raise → `BREAK_GLASS`); `HIGH`/`BREAK_GLASS` tiers then enforce their friction as usual.
- Override audit entries reference the **original** decision id (asserted by `test_audit_phase4`).
- `HIGH` tier requires `impact_ack=true` + `context_code`; `BREAK_GLASS` requires `break_glass=true`; `CHANGE_PRIORITY` requires `new_priority`.
- `hazmat` is not a valid incident type (enum has 4: accident/fire/flood/traffic_spike) → 422.
- Field name is `reoptimise_active`, not `reoptimise` → 422.

### Verified clean (loops 3–4 + post-audit)

- Payload fuzz (fuzz_a/b/c): 0 errors, 0 unexpected 5xx across the whole session log.
- Negative paths: 409 (what-if with nothing decidable), 404 (unknown sandbox/decision/incident), 422 (enums, ranges, min-lengths), recording path traversal blocked (relative + absolute).
- Audit: chain intact, tamper detection covered by tests, newest-first rendering, sim-clock timestamps only (0 non-sim entries across 39), survives in-process reset, not cleared by reset.
- Determinism: same seeds + pinned policy position → byte-identical decisions across process restarts.
- What-If residue: zero after strengthening the residue snapshot (rng states, `_processed`, pool fingerprint, decision/history/validation sizes — PR #20).
- Resilience: backend kill → `BACKEND UNREACHABLE` banner → auto-recovery.
- Guardrail: 16 invariant tests; reset zeroes `_processed`; negative-path integrity counts/duplicates clean.
- Zero console errors in loops 1–4.

## Known limitations — all resolved (PR #22)

Originally logged as out-of-scope observations; cleared in the backlog pass:

1. **Concurrency** — `AuditLog.append` now serializes counter + `previous_hash`
   read-modify-write on a `threading.Lock` (test: 100 appends across 4 threads →
   unique ids, valid chain). The rest of the engine state is now serialized too: every
   state-changing route and the feed daemon's appends hold `engine.lock`
   (`tests/jevcity/test_concurrency.py`). Before that, a stress run with 12 threads
   produced duplicate decision ids and a double-allocated unit.
2. **`sandbox_store` growth** — capped at 50 entries, oldest evicted
   (`test_sandbox_store_evicts_oldest_beyond_cap`).
3. **Persistence copy** — superseded. At PR #22 the What-If footer said "Recorded in
   session audit log · cleared on restart" (the `:memory:` default of that time). Since
   PR #46 the audit store is durable by default, and What-If is a dry run that writes
   nothing; the footer now reads "Dry run · nothing is written to the audit log".
4. **Cosmetic leftovers** — F-B2, F-B8, F-B9 fixed (see findings table).

## Post-QA changes (PR #40–#47 and the `feat/cityops` cleanup pass)

Changes after the loop log above, in order:

| Change | Where | Notes |
|---|---|---|
| Live-feed E2E tests, 3D topology view, dashboard polish | PR #40–#43 | The topology tab was later removed (redundant with City Ops) |
| Dead-code cuts and decision-path performance | PR #44 | |
| Bearer-token auth for `/api/*` | PR #45 | `ADIP_API_TOKEN`; locks out the bundled UI by design (see USER_GUIDE) |
| Durable audit store by default | PR #46 | `JEVCITY_AUDIT_PATH`, default `jevcity/audit/audit.db` |
| Rate limit and body-size cap | PR #47 | 60 requests/min by default |
| Cleanup pass (this branch) | see below | |

Cleanup-pass fixes:

- **Dashboard no longer trips the rate limit.** It polled about 80 requests/min against a
  limit of 60. It now polls the `/api/dashboard` bundle every 1.5 s and `/api/feeds` every
  30 s, and honours `Retry-After` on a 429 instead of flagging the API unreachable. Since
  26 December it also says that the figures are waiting, so old figures do not look current.
- **Live feeds actually start.** The feed daemon is now started and stopped by the app's
  lifespan (live mode only); `/api/feeds` reports real thread liveness.
- **Decision ids survive a restart.** The counter is seeded from the highest id in the
  durable audit log (`AuditLog.max_decision_seq`), the ids of override records included
  (`new_decision_id`).
- **Audit-first overrides.** An override or evidence attach is written to the audit log
  before it takes effect; if the write fails the API returns 503 and state is unchanged.
  A failed audit write on a policy switch sets the audit-write-failed banner instead of a 500.
- **Paths do not depend on the working directory** (`jevcity/paths.py`).
- **City Ops showed the superseded decision**, so a HOLD never cleared after an override.
  The newest record per incident now wins everywhere (`dashboard/src/lib/decisions.ts`).
- **City Ops theme and layout:** `dark:` styling now follows the in-app theme instead of the
  operating-system setting; the zoom buttons were inverted and now agree with wheel zoom; HTML
  labels no longer raise a `removeChild` error when the view unmounts.
- **Audit tab:** the duplicate "hash chain" panel was folded into the Audit Trail header, whose
  badge now reflects an actual verify result instead of a static "chained" claim.
- **Reserved scenario:** What-If `close_road` is accepted by the API but is a no-op, so the UI
  hides it.

Backend fixes carry regression tests; the dashboard fixes are covered by the browser run below.

### Backend review pass

A second, backend-only pass (logic review, coverage-guided, plus a repo-wide dead-code scan).
Each fix below has a regression test that fails without it:

- **State changes are serialized.** Every state-changing route and the feed daemon's appends hold
  one engine lock. Under 12 concurrent threads the unlocked engine produced duplicate decision
  ids, `dictionary changed size during iteration`, and a double-allocated unit.
- **Equity cannot bypass Invariant 5.** The EQUITY position's step-up could turn HIGH into CRITICAL
  with no supporting signals; it now needs the same two independent signals as any CRITICAL.
- **A failed audit append no longer burns an entry id.** The gap made the next id collide with an
  existing primary key after a restart, which left the log permanently unappendable.
- **Overriding a superseded decision is rejected (409).** It used to rebuild the record from the
  stale decision and silently discard the newer override or re-optimisation.
- **A failed audit write rolls back units an `ASSIGN_RESOURCES` override had taken** (the branch
  was untested).
- **`/api/simulation/start` now clears the same per-session state as `/reset`** (trust scores, the
  audit-failed banner, caches), through one `engine.reset_session()`.
- **A non-ASCII bearer value returned 500 instead of 401** on both APIs (`secrets.compare_digest`
  raises `TypeError` on non-ASCII `str`); the check is now one shared helper, `adip/auth.py`.
- **Dead code removed:** three helpers nothing in production called (`order_queue`,
  `hash_resources`, `pick_mode`) with their tests, an unused one-caller wrapper, and the
  cwd-relative `serving/audit.db` defaults (callers always passed a path).

Known limits left as they are:

- The engine assumes one process and one worker; the lock is in-process.
- Read (GET) routes do not take the lock, so a poll during a What-If run can briefly see sandbox
  state.
- In LIVE Laya mode one decision can hold the lock for up to about 20 s (two 10 s attempts),
  blocking other writes. Mock mode is unaffected.
- A cross-origin browser's CORS preflight is rejected by the auth guard when `ADIP_API_TOKEN` is
  set. The bundled dashboard is same-origin and sends no token.

Measured: 403 PR-tier tests pass; the 7 real-checkpoint tests (`-m "model or laya_live"`,
including live end-to-end determinism) pass. Line+branch coverage of the backend packages is 94%
overall, 97% excluding `vision/analyzer.py` (the live vision-model path, 41%) and
`serving/loadtest.py` (a benchmarking CLI, 0%).

Verification of the cleanup pass (measured):

- Backend: all PR-tier tests pass (`pytest -m 'not model'`, 403 after the backend review pass), `ruff` clean.
- Dashboard: `tsc`, 37 unit tests, lint and production build pass.
- Browser (Playwright, headless Chromium against the built dashboard served by the API):
  21/21 checks pass. They cover tab loads, City Ops zoom (buttons, and wheel zoom reaching the
  store so cluster markers appear and disappear), an override started from City Ops that clears
  the HOLD in the API and in the bell list, the Audit tab's Verify chain returning "CHAIN
  INTACT", What-If hiding `close_road`, and no console errors, 429s or 5xx. As a negative
  control, disabling the wheel-to-store zoom sync makes the cluster check fail (20/21).
- Soak: 332 s with the real dashboard open at the default 60 requests/min limit made 233 API
  calls, all HTTP 200, a steady 42 requests/min, and the UNREACHABLE banner never appeared.
- Both runs are reproducible: `dashboard/e2e/` (`npm test`, `npm run soak`; see its README).
- Not covered: mobile layouts, browsers other than Chromium, and `live` Laya/feed modes (they
  need the model checkpoint and network access).
