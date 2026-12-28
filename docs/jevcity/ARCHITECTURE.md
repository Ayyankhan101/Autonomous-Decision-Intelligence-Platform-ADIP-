# JevCity Architecture (plan Rev 2, repo-aligned)

## Pipeline (vertical slice)

```
simulation (seeded clock + events)
  → ingestion.validate            [validation point 1: hard reject / soft flag]
  → ingestion.correlate           [incident_id correlation, contradictions]
  → features.engineer             [simulated-time features]
  → models (severity | traffic | anomaly stubs)
  → validation of outputs         [validation point 2: status != ok → fail closed]
  → laya_adapter (mock|cache|live-unavailable)
  → guardrail.policy.decide       [validation point 3: invariants final authority]
  → allocate (greedy) → decision record → audit (append-only)
```

Six core processing agents + governance/presentation per plan §3:
simulation, preprocessing/features, severity, traffic, anomaly, **decision engine**
(= Laya adapter + policy guardrail); human override & audit; command-center API.

## Decision authority

Laya **proposes**, deterministic policy **decides**. Priority comes from the three
upstream models only (Invariant 5/10); Laya may suggest, hold, and recommend resources —
never finalize. `laya.suggested_priority` is always recorded separately from final
`priority` (Key Rule §3.1.3). `final_decision_source` ∈ {laya_proposed, policy_finalized,
fallback_rule, human_required}.

Guardrail order: hard reject → model failure → signal combination (2-signal CRITICAL rule)
→ Laya advisory handling → data-quality hold → confidence gates → allocation → record.

## Live-feed layer (workstream B)

```
Open-Meteo ──┐ rain ≥7.5mm/h: flood-risk flag and advisory; air quality and river flow: readings
GDACS FL ────┤ orange/red floods within 300 km: advisories
USGS ────────┤ earthquakes (M≥4.0, Peshawar bbox): advisories
GDACS EQ ────┤ earthquakes within 300 km: advisories
ReliefWeb ───┘ advisories
```

Every live source is context only and never creates an incident. Incidents come from
operator reports.

- `FeedManager` daemon thread cycles every ~5 min (jittered); per-feed health + circuit breaker (3 failures → hold open, probe after cooldown).
- `JEVCITY_FEED_MODE=live` wires `ResourcePool.peshawar()` (17 units at real station coords), resets `SimClock` to wall-clock UTC, starts the daemon. Env `mock` (default) keeps the deterministic seeded pipeline.
- `JEVCITY_CONTEXT_FEEDS=1` starts the same daemon in mock mode with six sources for information only (no GDELT, no ReliefWeb). They return no events, so the seeded pipeline does not change. The Dashboard shows them under **Real feeds**. The public demo uses this.
- Station coords static until real GPS telemetry is available; traffic synthetic (weather-modulated); Rescue 1122 CPS integration pending — no public API.

## Enhancements E1–E4 + demo-liveness

- **E1 trust scoring** — per-stream veracity from report history; mean veracity < 0.7
  fires `R-TRUST-DOWNWEIGHT-01` (priority stepped down one level, fake sources named).
  `POST /api/simulation/sybil` injects an honest seed + 2–10 fabricated reports for the
  demo (`test_trust.py`; rules table in `GUARDRAIL.md`).
- **E2 policy position sandbox** — runtime switch `RESPONSE_TIME | EQUITY | ECO`
  (`POST /api/policy/position`). New decisions follow the position; `reoptimise_active=true`
  re-decides open incidents (units released/reassigned) and emits `R-EQUITY-UNSERVED-01` /
  `R-ECO-ELECTRIC-FIRST-01` as matched rules. Writes `POLICY_POSITION_SWITCHED` audit
  entry **on the simulation clock**. Position is runtime config: persists across
  `/api/simulation/start` and `/reset` (only an explicit switch changes it) — pin it to
  reproduce seeded runs (`test_policy_sandbox.py`).
- **E3 decision lineage** — `GET /api/decisions/{id}` carries an optional `lineage` block
  (evidence terms, decisive clause, expression) for explainability demos (`test_lineage.py`).
- **E4 override friction** — server classifies each override into `LOW | HIGH | BREAK_GLASS`
  impact tiers; HIGH needs `impact_ack` + `context_code`, life-safety priority raises are
  BREAK_GLASS and need `break_glass=true` (missing → 422). `new_priority` is honored only
  for `CHANGE_PRIORITY` (stray values normalized away client- and server-side). Tiers +
  context stored on record and audit entry (`test_friction.py`).
- **Demo-liveness** — `GET /api/audit/verify` recomputes the full SHA-256 chain now
  (`{ok, entry_count, broken_at}`); `POST /api/simulation/laya-mode` hot-swaps the adapter
  mock|cache|live at runtime (live loads lazily, fail-closed routing unchanged).

## Vision evidence (image input)

Shared `vision/` package (used by JevCity and ADIP): image upload → local MLX VLM →
structured `VisionFacts` (`vision/schema.py`: scene, objects, damage severity,
per-field confidence, model id/version, status). `VisionAnalyzer`
(`vision/analyzer.py`) deliberately mirrors `LayaAdapter`: **mock** derives facts
purely from the image sha256 (byte-deterministic — seeded demos stay identical),
**cache** is keyed by sha256, **live** runs `mlx-vlm` (optional extra
`uv sync --extra vision`; model `mlx-community/Qwen2.5-VL-3B-Instruct-4bit`) in a
daemon thread with wall-clock timeout; failures (timeout, model error, malformed
output) fail closed to `UNAVAILABLE`/`INVALID_RESPONSE` — never guessed fields.
Images are content-addressed on disk (`datasets/vision/images/`, gitignored,
50-entry registry cap like the what-if store, except that an image an incident cites is
never evicted: when all 50 are cited, an upload is refused with 409; no wall-clock
timestamps anywhere in image metadata). The registry is in memory, so the app removes
image files that have no entry when the server starts (only the server app does this: an app built by a test or a script, as `create_app()` does by default, removes nothing); the `serving` app keeps its pictures in
`datasets/vision/serving-images/` so that the two apps never clear each other's files.

**Evidence, not authority:** facts attach post-decision via
`POST /api/incidents/{id}/images` → `IncidentRecord.vision` (display + audit) and the
only policy lever is the soft validation finding `severity_mismatch_vision`
(vision damage ≥ 2 ranks above the reported severity hint; `vision_findings.py`) —
no severity writes, no ML-triad changes, Invariant 16 untouched. Attach emits a
`VISION_ATTACHED` audit entry stamped with the simulation clock; the chain stays
valid. ADIP mirrors the upload at `POST /images` and accepts optional
`/decide.image_ids`: evidence suffixes the explanation and lands in the
`vision_json` audit column without touching `decision_json`, so replay stays
bit-for-bit.

## Confidence gates (§5.8)

```
overall_confidence = min(severity_confidence, traffic_confidence, 1 - data_quality_score)
AUTO eligible only if overall_confidence >= 0.6            # OVERALL_GATE
                    AND laya answer_confidence >= 0.5      # LAYA_ANSWER_CONFIDENCE_GATE (separate!)
```

Laya's `answer_confidence` is **never** folded into the min() (§5.8 correction).
Both numbers are **uncalibrated** until JevCity-fixture temperature fitting (ERRATA C3,
Invariant 11). Interim thresholds are demo defaults, not calibration claims.

## Laya state builder

Compact, decision-relevant fields only (LayaState schema): incident identity + zone +
simulated time + weather/traffic context + bounded attributes (vehicles/injuries/lanes)
+ model outputs with confidence + data-quality score/reasons + resource availability +
competing incidents count. Free-text `notes` **never** enters the state — handled by
anomaly/validator as data (Invariant 16). State and questions are sha256-hashed;
cache key = `state_hash + questions_hash + checkpoint + device + dtype` (Phase 0 item 20).

`answer_confidence` derivation (ERRATA C2): top-of-distribution probability from the
normalized response; upstream `answer_confidence` verified **absent** from raw laya-mlx
output (Phase 3 C6 live contract test) — derivation is the contract.

## Laya LIVE mode (Phase 3)

`LayaAdapter(mode=LIVE)` runs the real in-process `laya_mlx` agent (checkpoint
`aac6fef/laya-typed-decisions-mlx`, float16). Call path per `ask()`:
breaker gate → retry (TimeoutError only, `LIVE_MAX_ATTEMPTS=2`) → predict on a daemon
thread with `LIVE_TIMEOUT_S=10.0` wall-clock → `to_raw` (C1 shape: answers carry
choice/probabilities/noul, **no** `answer_confidence`) → `normalize` (derivation +
state/questions hashes). Fail-closed: runtime error → `UNAVAILABLE`, overrun →
`TIMEOUT`, unextractable raw → `INVALID_RESPONSE`, all surfaced as
`MODEL_DEGRADED` policy-side (`FALLBACK_RULE`), never an auto-decision.

Circuit breaker: `LIVE_BREAKER_THRESHOLD=3` consecutive failures opens calls
(`error_code=circuit_open`, status `UNAVAILABLE`) with a half-open probe allowed
every `LIVE_BREAKER_PROBE_EVERY=5`th blocked call; success resets. Lazy agent load
(`_live_agent()` module cache) inside the timeout thread, so cold start cannot
blow the wall clock. `health()` probe reports mode/runtime/checkpoint/router_model/
device/dtype/live_agent_loaded/live_timeout_s/breaker_open.

Guardrail sources on LIVE outcomes (one explicit source per decision,
`LayaBlock.final_decision_source`): suggestion matches policy → `LAYA_PROPOSED`;
modified → `POLICY_FINALIZED`; Laya unavailable → `FALLBACK_RULE`; review/low-AC
hold or rejected input → `HUMAN_REQUIRED`. Every record stamps `policy_version`.

Free text (weather/traffic_level) is control-char-stripped and clamped to
64 chars in `build_state`; `render_state` is `key=<json>` lines, so payload
newlines cannot spoof structure (tests/jevcity/test_laya_adapter.py).

Tests: model-free live-path suite (`test_laya_adapter.py` fail-closed,
`test_resilience.py` retry+breaker, `test_decision_source.py` sources) + live
checkpoint smoke (`test_laya_live.py`, marks `model` + `laya_live`, CI step
"LayA live smoke" in the macos job).

## Seeding & determinism

`SeedConfig(session_seed=42, scenario_seed=7)` → two `random.Random` streams
(`simulation/seeds.py`). Same seeds reproduce event order, attributes, injection modes,
resource states. SimClock epoch = 2026-09-27T10:00Z; **no host wall-clock anywhere** in
feature/decision timestamps (every audit append passes the sim clock explicitly).

Determinism caveat (QA-verified): the E2 policy position is runtime config and persists
across start/reset — same seeds with a *different* position legitimately diverge.
Pin the position to reproduce; with it pinned, decisions are byte-identical across
process restarts.

## Decision states (6 — ERRATA C6)

`AUTO_APPROVED · HOLD_FOR_HUMAN · REJECTED_INPUT · CONTENTION_ESCALATION ·
OVERRIDE_ACTIVE · MODEL_DEGRADED`

Laya reason codes (accompany states): `LAYA_TIMEOUT, LAYA_INVALID_RESPONSE,
LAYA_LOW_ANSWER_CONFIDENCE, LAYA_SUGGESTION_BLOCKED_BY_POLICY, LAYA_FALLBACK_POLICY_ONLY`.

## Signal independence (Invariant 10 + ERRATA C5)

Eligible for the 2-signal CRITICAL rule: `severity_model`, `traffic_impact_model`,
`situational_anomaly_model`. Heuristic/threshold implementations **count** when they are
separately implemented + versioned (traffic-heuristic-0.1.0, anom-threshold-0.1.0).
Ineligible: Laya output/rationale, raw incident text, operator suggestion pre-override.

## Audit (Phase 4)

SQLite `audit_log`: INSERT-only via triggers (UPDATE/DELETE → `RAISE(ABORT)`), hash-linked
`previous_hash`/`entry_hash`. `validate_chain()` finds a changed, inserted or removed entry inside
the chain. It cannot see a rewrite of the whole file, nor, on its own, entries cut off at the end:
the running server remembers the newest entry it wrote, and the history file keeps the newest hash
of each run, so a cut tail is reported while either of them is there. Every decision
emits an entry with actor/action/reason/timestamp/before-after/decision id/policy version/
model versions + full Laya metadata block (§3.1.4). Overrides require operator_id + reason
(Invariant 7). `dry_run` entries are rejected at the API (Invariant 15).

**Read model:** `GET /api/audit?limit=100` returns entries **newest-first**;
every entry's `timestamp` is the simulation clock (`POLICY_POSITION_SWITCHED`
included — QA loop 2), and `recorded_at` is the real time of the write. The log is append-only:
it survives `/api/simulation/reset` (reset clears session state, not history) and, when it is a
file, a restart. With `JEVCITY_AUDIT_PATH=:memory:` it ends with the process. The list of
actions is in [`API.md`](API.md), "What the audit log holds".

**Operator identity:** `operator_id` = opaque non-empty string. With sign-in off (the default) it
is whatever the client sends. With `JEVCITY_LOGIN=1` the server writes the signed-in user name
instead (see "Access layer" below). Actor `system` is reserved for engine-emitted entries, and
the names `system` and `operator` cannot be given to an account. **Read-only guarantee:** the
audit routes are `GET /api/audit`, `GET /api/audit/verify`, `GET /api/audit/chain` and
`POST /api/audit/verify-copy`. None of them writes: the last one changes a copy in memory and
only reads the stored records. No PUT/PATCH/DELETE route exists and SQL triggers abort
mutations.

**Laya metadata** on both `DECISION_EMITTED` and `OVERRIDE_APPLIED` entries: checkpoint,
router model, status, state/questions hash, questions version (`q-0.1.0`), suggested
priority, answer confidence, latency, `guardrail_applied`, `final_decision_source`,
`fallback_used` (status != OK), `guardrail_modified` (source == POLICY_FINALIZED;
LAYA_PROPOSED → False, no suggestion → None).

**Hash stability:** `entry_hash` is computed over the stored payload JSON minus the hash
field itself (`payload_hash()`), so adding schema fields never invalidates old rows.

**Export:** `uv run python tools/export_audit.py [--db PATH] [--out FILE]` dumps JSONL
read-only (`mode=ro`), refusing `:memory:` and failing non-zero on a broken chain
(`jevcity/audit/export.py`). The CLI adds no API route.

## What-If

Sandboxed `run_what_if`: predefined scenarios only (remove_one_ambulance, second_emergency,
and `close_road`, which is accepted but reserved: a deliberate no-op the dashboard hides);
results always carry `dry_run=true, audit_written=false,
live_state_mutated=false`. Isolation is enforced by `sandbox_scope()`
(`engine.py`): on entry it snapshots the simulation clock, fired-events set, generator
counters, both RNG stream states, resource pool, `_processed` cursor, decision/history/
validation collections, trust scores, engine `_counter`, and audit entry count —
restored on exit, so a dry-run cannot tick the live clock, consume incident ids, or
leave any residue (regression-tested by the residue assertions in
`test_edge_coverage.py`; `sandbox_store` keeps results keyed `sbx-*` for
`GET /api/what-if/{sandbox_id}/result`). Second-emergency's sandbox incident is also
rolled back from the live registry on completion. The Laya cache uses an isolated
namespace (Inv 6/15).

## Dashboard (Phase 5, and the product interface)

React + TypeScript + Vite + Tailwind app in `dashboard/`, built to `dashboard/dist` and
served by the API at `/` (`StaticFiles` mount, skipped when `dist` is absent; `/api/*`
routes unaffected, see [`API.md`](API.md) for the list). CORS middleware allows only the Vite dev
server (`http://localhost:5173` and `http://127.0.0.1:5173`); no other web page may call the API from a browser. Data layer polls the combined `GET /api/dashboard`
bundle (state, incidents, decisions, resources, audit) every **1.5 s** and `GET /api/feeds`
every **30 s**; on HTTP 429 it honours `Retry-After` instead of flagging the API unreachable.
That keeps a single dashboard at about 42 requests/minute. Decision History, Trust & Audit, search and
the health check add their own requests, so the default guard is 180/minute per client (it was 60).

**Pages** (`PAGES` in `dashboard/src/lib/views.ts`, opened with `?view=`): Dashboard; City Operations
(2D map of the 5 zones, incident and fleet lists, and the case panel); 3D City View; Presenter; Decision
History (tabs Decisions and Reports); Trust & Audit (tabs Overview, Decision trace, Policy checks, Fairness,
Audit chain); Settings (simulation and AI models, simulated travel, policy position, outside feeds, roles,
System Diagnostics). Search, help, the notification bell and the account menu are in the header, and in the
sidebar on the Presenter. The page-by-page plan is in [`PRODUCT_UI.md`](PRODUCT_UI.md). The What-If page, the
fleet pool, the command drawer and the old Audit Trail and Governance pages are gone. The What-If routes remain.
The code is in `dashboard/src/components/` (`history/`, `trust/`, `shell/`, `city/`, `ops/`) and `src/lib/`.

**Inspector split** (now inside the case panel, under "Full technical record"): upstream ML triad signals → Laya advisory card (suggested priority,
answer confidence, probability distribution bars, status `laya_*`, checkpoint, router @
device, guardrail flag, latency, state hash) side-by-side with the deterministic policy
card (governed priority, decision state, final decision source, matched rules, structured
reasons); divergence banner when policy modifies Laya's suggestion. Advisory card has a
**display-only** hide/show toggle — no frozen endpoint can switch the adapter's runtime
mode; policy authority and audit are unaffected either way.

**Required UI states:** backend unreachable (banner + header badge), simulation paused
(header), model degraded (header `last_laya_status` badge + `MODEL_DEGRADED` state),
audit write failed / server error (5xx classified in the API client), contention alert
(any `CONTENTION_ESCALATION`), bad-data hold (hard-rejected incidents / `REJECTED_INPUT`
decisions), and with sign-in on, the sign-in page (the app stays closed until the backend has
said who is signed in).

**Override + audit in UI:** Override modal enforces non-empty `operator_id` + `reason`
(Invariant 7), posts to the existing `POST /api/overrides`; with sign-in on it shows the
signed-in name instead of a field. The Audit chain tab of Trust & Audit lists records
(actor, action, reason, the Laya metadata block, entry/previous hashes under "Details"). The
hashes are checked by the server (`GET /api/audit/chain` recalculates them on every call for a role with the `verify` permission; for another role
the check does not run and the verdict is `null`), not
by the browser.

## History store and access layer (product interface)

**History store** (`jevcity/history/`, routes in `jevcity/api/history_routes.py`). A convenience copy of
the decisions for the pages Decision History and Trust & Audit. It is not the proof that records were not
changed: that is the audit chain.

- `recorder.py`: `HistoryRecorder` hooks `engine.on_record`, which the engine calls under its lock for every
  decision record that is kept. What-If and dry runs never reach it. `capture()` copies decisions, trip steps
  and case state into memory under the lock, and touches no file. `flush()` writes the queue to SQLite after the
  lock is released, so a slow or locked file never holds up the clock or a request. The driver thread flushes
  every tick (0.25 s), and every history read flushes first.
- `store.py`: `HistoryStore`, one SQLite file in WAL mode. Tables `decisions`, `cases`, `trips` and `runs`. A
  decision row is written once and never changed (triggers refuse UPDATE and DELETE). Whether a row is the newest
  of its case, and whether the case ended, is worked out when it is read. The schema version is 2. A version 1 file
  is migrated when it is first opened (a decision row gets the column `validations_seen`, the number of input
  checks that existed when the decision was made). A file with a newer schema version is refused with a clear
  message, not opened. Default path: the audit path with `-history` in the file name (`JEVCITY_HISTORY_PATH`
  overrides it; `:memory:` when the audit is).
- A run is a random id for the process plus the session number, which grows with each reset. Incident and
  decision ids normally continue across runs, but they can repeat (an in-memory or replaced audit file, a replayed
  recording), so a stored record is named `<run>.<decision id>`.
- `checks.py` derives the eight policy checks from a stored record and its validations. It does not run policy
  again. `analytics.py` makes the figures of `GET /api/analytics`. `chain.py` reads the audit chain for the
  pages, using the one hash check of `jevcity/audit/log.py`.
- The history also keeps the newest audit hash that each run saw. `GET /api/audit/chain` sets
  `newest_seen_missing` when that hash is no longer in the audit file, and `GET /api/health` reports it. The hash
  check alone cannot show that records at the end were removed, because the records that are left still chain
  correctly. A row of the chain can have `entry_id` null when its stored id is damaged.
- Failure is shown, not hidden. A write that fails keeps the rows in the queue (capped at 10,000 decisions and
  10,000 trip steps, and drops are counted) and `GET /api/health` reports it. A read after a failed write answers
  `503`. Rows still in memory are lost if the process dies before a flush.

**Access layer** (`jevcity/api/access.py`). Off by default, and then the API is an open demo, or protected by
`ADIP_API_TOKEN` alone. `JEVCITY_LOGIN=1` turns it on.

- `ROUTES` maps each `(method, path)` under `/api` to "nothing" (the three sign-in routes), "signed in", or one
  of six permissions. A route without a row is refused. A test walks the routes of the app and fails when one has
  no row.
- Two steps: a middleware step (`Access.refuse`) finds out who is asking, from the session cookie or the service
  token, after the body cap and the request limit; a dependency on every route (`Access.authorize`) checks the
  permission before the body is validated.
- Five roles (Administrator, Manager, Operator, Reviewer, Auditor) map to six permissions (`report`, `decide`,
  `resolve`, `policy`, `simulate`, `verify`). The roles table is also sent by `GET /api/auth/me`, so the pages
  show what the server enforces.
- Accounts and sessions are in a separate SQLite file (`JEVCITY_ACCOUNTS_PATH`, mode 0600), made on the command
  line (`python -m jevcity.api.access`). Passwords are hashed with scrypt, and only the SHA-256 of a session token
  is stored. Sessions last 12 hours and are read from the file on every request, so removing an account or
  changing a password ends its sessions at once.
- Failed sign-ins are counted in memory for each client address and user name. A write that uses the cookie must
  come from the same origin. `Access.signer` puts the signed-in user name into the audit entry.

## Tests map (plan §6 gates)

| Gate | File |
|------|------|
| Invariants 1–5, 9–16, dual-confidence, plan §6 six guardrail scenarios | `tests/jevcity/test_guardrail_invariants.py` |
| Seeding, clock, correlation, adversarial notes | `tests/jevcity/test_simulation.py` |
| Allocation / contention | `tests/jevcity/test_allocation.py` |
| Audit append-only + hash chain + dry-run block | `tests/jevcity/test_audit.py` |
| Audit Phase 4: route freeze, original visible after override, Laya status/metadata auditable | `tests/jevcity/test_audit_phase4.py` |
| Audit export (JSONL, chain-validated, read-only) | `tests/jevcity/test_audit_export.py` |
| Adapter determinism/cache/fail-closed + injection resistance (Inv 16) | `tests/jevcity/test_laya_adapter.py` |
| Laya response-schema/failure battery (plan §6, Inv 12/13) | `tests/jevcity/test_laya_schema_battery.py` |
| LIVE retry + circuit breaker | `tests/jevcity/test_resilience.py` |
| Decision sources on LIVE path (Inv 7-adjacent) | `tests/jevcity/test_decision_source.py` |
| Live checkpoint contract smoke (C6; marks `model laya_live`) | `tests/jevcity/test_laya_live.py` |
| E2E one-pass (replay → live event → triad → Laya → guardrail → dashboard → audit) + latency-budget degradation composite | `tests/jevcity/test_e2e_pipeline.py` |
| What-If isolation (Inv 6/15) | `tests/jevcity/test_whatif.py` |
| API contracts, override 422s | `tests/jevcity/test_api.py` |
| Schema freeze | `tests/jevcity/test_schemas.py` |
| Phase 5 dashboard: CORS, static mount, frozen routes with dashboard, sim/override/What-If/bad-data flows | `tests/jevcity/test_dashboard_phase5.py` |
| Sign-in, roles, the `ROUTES` table, the accounts command | `tests/jevcity/test_access.py`, `tests/jevcity/test_access_api.py` |
| History store, recorder, the eight policy checks, analytics and the history routes | `tests/jevcity/test_history_recorder.py`, `test_history_checks.py`, `test_history_analytics.py`, `test_history_api.py` (helpers in `history_scenarios.py`) |
| `LayaBlock.distribution` plumbing on LIVE path | `tests/jevcity/test_laya_distribution.py` |
| Fixture honesty (C4 gates + measured fail report) | `tests/jevcity/test_fixtures.py`, `tests/jevcity/test_eval_model.py` |
| E1 trust scoring + Sybil flood | `tests/jevcity/test_trust.py` |
| E2 policy position switch, reoptimise + sim-clock audit | `tests/jevcity/test_policy_sandbox.py` |
| E3 decision lineage block | `tests/jevcity/test_lineage.py` |
| E4 override friction tiers, stray `new_priority` normalization | `tests/jevcity/test_friction.py` |
| Demo beats / CLI script | `tests/jevcity/test_demo_script.py` |
| Demo-liveness (audit verify, mode hot-swap, backend recovery) | `tests/jevcity/test_liveness.py` |
| Edge + negative paths (404/409/422), what-if residue snapshot | `tests/jevcity/test_edge_coverage.py` |
| Replay recordings + path-traversal guard | `tests/jevcity/test_replay.py` |
| Feature engineering | `tests/jevcity/test_features.py` |
| ML dataset/model/wrapper contracts | `tests/jevcity/test_ml_dataset.py`, `tests/jevcity/test_ml_models.py`, `tests/jevcity/test_wrapper.py` |
| Vision evidence: schema/store/analyzer (mock+cache determinism, eviction) | `tests/vision/test_schema.py`, `tests/vision/test_store.py`, `tests/vision/test_analyzer.py` |
| Vision live mlx-vlm smoke (model tier; `uv sync --extra vision`) | `tests/vision/test_live.py` |
| Vision API routes + soft flag + attach audit + engine | `tests/jevcity/test_vision_api.py` |
| ADIP vision: `/images`, `/decide.image_ids`, replay-safe `vision_json` | `tests/test_vision_adip.py` |
| Event-pipeline load/latency check (bench, not pytest) | `benchmarks/jevcity_pipeline_bench.py` |

## Repo coexistence

- Triage platform (`adip/`, `serving/` port 8100, `evals/`, `benchmarks/`) untouched.
- JevCity API = port **8200** (`jevcity/api/app.py`).
- Runtime evidence reused: laya-mlx latency/calibration artifacts cited in
  `PHASE0_SIGNOFF.md`; live integration remains Phase 3 (adapter fails closed today).

## ML models (Phase 2)

| Model | Version | Method | Labels | Confidence / uncertainty |
|-------|---------|--------|--------|--------------------------|
| severity_predictor | sev-gb-1.0.0 | GradientBoosting + CalibratedClassifierCV (sigmoid) | hint mapping (minor→LOW, moderate→MEDIUM, severe→HIGH, severe+injuries≥2→CRITICAL) | calibrated P(predicted class) |
| traffic_impact_predictor | traffic-gbr-1.0.0 | GradientBoostingRegressor + quantile (0.1/0.9) | approved heuristic `traffic_delta` (sign-off item 3, ERRATA C5) | `confidence = 1 − (p90 − p10)` interval width |
| anomaly_detector | anom-ml-1.0.0 | LogisticRegression (data-quality) + IsolationForest (situational) | `quality_hints.injection_mode` present → dq_label=1 | `data_quality_score = P(bad)`; hard_rejected → forced 1.0 |

Shared: fixed-order encoder `jevcity/models/encode.py`, dataset `datasets/jevcity/ml/dataset.jsonl` (split `i % 5 == 0` held-out), wrapper `jevcity/models/wrapper.py` (timeout 0.5 s → TIMEOUT / fail-closed anomaly, exceptions → ERROR, measured latency), metrics `evals/eval_ml.py` → `evals/results/ml-phase2-v1.json`. Laya state carries `severity_model_version` + `traffic_model_version`; `overall_confidence` §5.8 min() unchanged (Laya excluded).

## CI / repo protection

- `.github/workflows/ci.yml`: `lint + model-free tests` (ubuntu, PR + push, junit
  artifact on failure) → `strict eval (macos)` (main/dispatch only: model tier
  `model and not laya_live`, live smoke `laya_live`, C4 gate **warn + job-summary**
  while C4 open — flip step to hard-fail after Gate 1 closes). Least-privilege
  `permissions: contents: read`, per-ref concurrency cancel, job timeouts.
- Ruleset `main-protection` (id 24235972): block force-push + deletion, require
  check `lint + model-free tests` (non-strict). **Required check blocks all
  direct pushes to `main`** (a new head cannot carry checks yet) — therefore
  **all changes land via branch + PR** (rebase-merge keeps linear history; unit
  job runs on PRs; macOS job is main-only by design and is not required).
- `.github/dependabot.yml`: monthly, one grouped PR each for github-actions, uv and the dashboard
  npm packages (major versions and the optional `mlx-vlm` are left for manual bumps).
- Freshness guard: `tests/test_schemas_export.py` — `schemas/*.json` must match
  `uv run python -m jevcity.schemas.export` byte-for-byte.
