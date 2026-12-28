# JevCity API (plan §5 — frozen endpoint list)

Base: `http://localhost:8200` · run: `uvicorn jevcity.api.app:app --no-proxy-headers --port 8200`
JSON Schema exports (dashboard contract): `schemas/*.json` via `python -m jevcity.schemas.export`.

The 16 plan-frozen endpoints below are unchanged; **additive** endpoints (17 in
total, counting the feed, vision, assigned road-route preview, incident-resolve and simulated-travel routes) were added.
The dashboard/demo ones: `POST /api/simulation/resume` (because `start()` resets state —
without it, pause → resume silently wiped the session),
`POST /api/overrides/impact` (enhancement 4: read-only override risk preview),
`POST /api/policy/position` (enhancement 2: runtime three-position policy selector
RESPONSE_TIME/EQUITY/ECO — new decisions follow the new position unless
`reoptimise_active=true` re-runs open incidents),
`GET /api/audit/verify` (demo-liveness: recompute the SHA-256 hash chain now,
returns `{ok, entry_count, broken_at}`), and
`POST /api/simulation/laya-mode` (demo-liveness: hot-swap adapter mock|cache|live;
live loads lazily on the first decision), and
`POST /api/simulation/sybil` (enhancement 1: Sybil-flood injection — honest seed +
2–10 fabricated reports from fake identities, feeding per-stream trust scoring), and
`GET /api/dashboard` (optimization: one round trip per poll returning
`{state, incidents, decisions, resources, audit}`).
43 routes under `/api` in all: the 16 frozen, the additive ones above and below, and 10 for the product
interface (sign-in, decision history, analytics, policy checks, the audit chain and health, see
"Product interface routes"). Each one has a row in the `ROUTES` table of `jevcity/api/access.py`, repeated under
"Permissions" at the end. A route without a row is refused when sign-in is on. Live feeds (workstream B1,
additive): `GET /api/feeds` — feed health + weather, air quality and river readings + advisories;
`POST /api/feeds/refresh` — force one poll cycle. Env `JEVCITY_FEED_MODE=mock|live`
(live wires the Peshawar fleet, resets the sim clock to wall-clock UTC, and
starts a 5-min `FeedManager` daemon). Feeds hit free no-key public APIs only
(Open-Meteo, USGS, GDACS, NASA EONET, GDELT, ReliefWeb). With `JEVCITY_CONTEXT_FEEDS=1` the
mock mode starts the same daemon for information only: weather, air quality, river flow, USGS, GDACS and
NASA EONET, without GDELT (it often refuses shared addresses) and ReliefWeb (it needs an approved name). These
pollers return no events, so `mode` stays `mock` and the simulation, the Presenter and the simulated trips
do not change. Workstream B2: `SimulationIncidentRequest`
gains optional `lat`/`lon` (None → zone-centroid + jitter); `IncidentRecord` and
`Resource` responses gain `lat`/`lon` (live: station coords; mock: centroid).
Vision-evidence routes
(5 additive, beyond the plan): `POST /api/images` (JSON base64 upload, ≤ 5 MB,
PNG/JPEG/WebP by magic bytes, extraction runs synchronously in the request),
`GET /api/images/{image_id}/facts`, `GET /api/images/{image_id}/raw`
(original bytes for dashboard thumbnails; 404 if evicted from the in-memory
store; `Cache-Control: public, max-age=86400` only with sign-in off and no token set, else
`private, no-store`; the store keeps 50 images and evicts the oldest, but never one that an
incident cites: when all 50 are cited the upload answers `409`), `POST /api/incidents/{incident_id}/images`
(attach — evidence on the incident record + `VISION_ATTACHED` audit entry; the actor is the signed-in person, else
`system`, and the reason holds the image hash as `image=<sha256>`),
`POST /api/vision/mode` (hot-swap `mock | cache | live`).

## Ids and configuration

- **Incident ids continue after a restart.** The counter is seeded from the highest
  `inc-NNNNN` in the durable audit log (`AuditLog.max_incident_seq`), as decision ids
  already are (`max_decision_seq`), and stays monotonic across `/api/simulation/start`
  and `/reset` like the decision counter. A fresh in-memory audit still starts at
  `inc-00001`. Because the audit chain is kept across a reset, ids after a reset
  continue (`inc-00004`, not `inc-00001`) once the session has issued any. Start and
  reset re-read the audit's highest id, so a new report never reuses an id the audit
  already holds, including the ids a recording replay wrote. A replay writes its
  recording's fixed ids (`inc-00001`..`inc-00008` for `sim-session-v1.jsonl`) by
  design; ids are never reused for *new* reports.
- `JEVCITY_LAYA_MODE=mock|cache|live` (default `mock`) selects the Laya adapter at
  startup, next to `JEVCITY_FEED_MODE`. Any other value, including an empty one, stops
  startup with an error naming the variable and the allowed values. It does not touch
  the Laya confidence gates or any guardrail rule; `/api/simulation/laya-mode` still
  switches the adapter at runtime.
- `JEVCITY_LAYA_FUNCTION`, `JEVCITY_LAYA_REGION`, `JEVCITY_LAYA_KEY_ID` and
  `JEVCITY_LAYA_SECRET` (default: not set) make live mode ask the model on AWS Lambda
  (`deploy/aws/laya`) instead of the one on this computer. If only some of them are set,
  startup stops. `GET /api/state` says which one live mode uses, in `laya_live_on`:
  `aws` or `this computer`.
- `JEVCITY_SERVICE_RADIUS_KM` (default `50`) sets the farthest a report may lie from the
  Peshawar service centre (34.0151, 71.5249). The separate 15 km zone test binds first
  beyond about 25 km, so this setting can only tighten the area, not widen it. It is
  read once at startup. A value that
  is not a finite number above zero stops startup with an error naming the variable.
  It feeds the `R-LOCATION-OUTSIDE-SERVICE-AREA-01` guardrail rule
  ([`GUARDRAIL.md`](GUARDRAIL.md)); a report that rule holds is a normal
  `HOLD_FOR_HUMAN` decision whose reasons state the distances, and an operator can
  still dispatch it with `ASSIGN_RESOURCES`.

## Reads

| Method | Path | Response model |
|--------|------|----------------|
| GET | `/api/state` | `StatePayload` — dashboard polls every 1–2 s |
| GET | `/api/incidents` | `IncidentListResponse` |
| GET | `/api/incidents/{incident_id}` | `IncidentResponse` (incident + validation + latest decision, plus `reports`: the accepted reports oldest first, and `validations`: one check result for each received report, also the rejected ones). The reports carry the written note and the map point |
| GET | `/api/incidents/{incident_id}/routes/{resource_id}` | `RoutePreview` — read-only assigned road-route preview (optional provider). **404** for an unknown incident or an unknown `resource_id`; a known unit that is not assigned to the incident answers **200** with `status: "unavailable"` and a reason |
| GET | `/api/decisions` | `DecisionListResponse` |
| GET | `/api/decisions/{decision_id}` | `DecisionRecord` (includes optional `lineage` block — evidence terms, decisive clause, expression; enhancement 3) |
| GET | `/api/resources` | `ResourceListResponse` — every row carries `availability_source: "simulation"` (unit status and availability are simulated; no dispatch or vehicle-location feed is connected), so a client can label it. The dashboard bundle's `resources` slice carries it too |
| GET | `/api/audit?limit=100` | `AuditListResponse` — entries newest-first |
| GET | `/api/dashboard?audit_limit=100` | `DashboardPayload` — combined poll bundle: `state` + `incidents` + `decisions` + `resources` + `audit` in one response (optimization: 5 round trips → 1). `audit_limit` is 1 to 1000. With `include_execution=true` the answer also holds `execution`, the snapshot that `POST /api/simulation/execution` returns |
| GET | `/api/feeds` | `FeedsResponse` — live-feed health (per-feed ok/fail/counts), `weather`, `air_quality` (US index, PM2.5, PM10) and `river` (modeled discharge for each day), and the latest advisories. A feed whose last poll is more than two cycles old is reported as not ok (`detail` is `no_recent_poll`), and a reading is `null` or empty unless its feed is ok. No feeds when `JEVCITY_FEED_MODE=mock`, unless `JEVCITY_CONTEXT_FEEDS=1` |

## Simulation controls

| Method | Path | Body |
|--------|------|------|
| POST | `/api/simulation/start` | `{session_seed, scenario_seed, recording?, speed?}` — `recording` = JSONL filename under `datasets/jevcity/` streams the recording through the live pipeline (sync; `speed` reserved for live pacing) |
| POST | `/api/simulation/pause` | — sets `running=false`; inject endpoints (`/simulation/incident`, `/bad-data`, `/sybil`, `/second-emergency`) then return **409** until resume (reads unaffected) |
| POST | `/api/simulation/resume` | — continue current session **without** reseed/clear (`start` resets — additive extension fixing pause/resume data loss) |
| POST | `/api/simulation/reset` | `{session_seed, scenario_seed}` |
| POST | `/api/simulation/incident` | `{incident_type, zone, severity?, source_id? (max 64 chars), notes?, multi_report?, lat?, lon?}` |
| POST | `/api/simulation/bad-data` | `{mode: missing_fields\|out_of_range\|conflicting_reports\|adversarial_notes, target_incident_id?}` — **404** unknown `target_incident_id`, **409** when that incident is already resolved (a closed incident is not re-decided) |
| POST | `/api/simulation/sybil` | `{incident_type?, zone?, severity?, reports? 2–10}` — Sybil flood: honest seed + N fabricated reports from fake identities; response `{ok, incident_id, fake_sources, decision_ids}` (enhancement 1) |
| POST | `/api/simulation/second-emergency` | `{incident_type?, zone?}` |
| POST | `/api/simulation/execution` | `{speed}` — turns simulated travel on, or sets its speed. `speed` is 1, 2, 4, 8 or 16 (default 4). Answers the execution snapshot: `session`, `enabled`, `speed`, `updated_at`, `speed_mps`, `response_seconds`, `units` and `events`. A unit on a trip has its `route`, the simulated `traffic` on each part of it (0 free, 1 slow, 2 heavy), `duration_s` for the whole way, and up to two `alternatives` (`route`, `traffic`, `distance_m`, `duration_s`) until it arrives; the unit always takes the fastest way. **422** for another speed, or when the local road data is missing. **409** with live feeds or the station fleet: simulated travel needs the mock fleet |

All other control responses: `SimulationActionResponse {ok, incident_id, decision_ids}`.

## Unit selection reasons (`DecisionRecord.unit_review`)

`unit_review` is `null` when allocation was not evaluated, for example a case held for
human review. Otherwise it is
`{units, unavailable_types, ranking, position_source, fallback_reason, type_substitution}`:

- `units`: every unit of the requested types, each with `resource_id`, `type`, `zone`,
  `status` (when the choice was made), `selected`, `reason_code`, `reason` and
  `estimated_travel_s` (only when units were ranked by road time).
- `unavailable_types`: requested types that had no available unit.
- `ranking`: `road_time`, `zone_then_id` or `eco_score`; `null` when nothing was
  dispatched or a route-reviewed override set the assignment.
- `position_source`: for `road_time`, `simulation` (mock-mode marker positions) or
  `station_and_report`.
- `fallback_reason`: for `zone_then_id`, why road time was not used.
- `type_substitution`: `null` unless an operator's `ASSIGN_RESOURCES` replaced the unit
  types Laya recommended with the policy table's (see below); then the sentence saying
  what Laya recommended and what was used instead.

With `JEVCITY_OSRM_URL` set, the allocator takes the free unit with the shortest
estimated road time, then the lowest unit ID; units without an estimate rank last.
Without a router, or when it gives no usable answer, it takes a free unit in the
incident's zone, then the lowest unit ID. The ECO position always takes the highest eco
score. Road times come from one OSRM `table` request per decision (1 s in total for the
whole answer, not 1 s per read; an answer over 1 MB is refused; cached per trip; 30 s pause
after any failure of the router: no answer in time, too large, an error status or a reply
that cannot be trusted; a position off the road map is not a failure), are free-flow estimates without live
traffic, and are computed from simulated or static station positions, not live GPS.
Unit availability is simulated.

An operator's `ASSIGN_RESOURCES` follows the same allocation. Unit types are checked
against the table the automatic allocation falls back on (accident: ambulance, police;
fire: fire truck, ambulance; flood: flood response, police; traffic spike: traffic
management, police). If Laya's recommended type is in the table for the incident type it
is used; if it is not (a traffic unit for a fire) or Laya recommended none, the table's
types are used in order and one unit is dispatched from the first type with a free unit.
The replacement is stated in the override record's `reasons`, in `unit_review.type_substitution`
and in the `OVERRIDE_APPLIED` audit reason; Laya's own recommendation stays on the record
(`laya.recommended_resource_type`, `recommended_resources`). Free units are ranked as above
(road time, else zone then unit ID) and `unit_review` lists every unit of those types with
why it was or was not picked, after any units the incident already held. With no free
unit of the types chosen (Laya's recommended types, or the policy table's after a
substitution) nothing is assigned, nothing widens to other types, no error is returned,
and the override record's `reasons` and `unit_review.unavailable_types` state the
shortage and name the types tried. A rejected input (`REJECTED_INPUT`) gets no unit. A
LOW priority does not stop an operator's assignment. `POST /api/overrides/impact` for
`ASSIGN_RESOURCES` reports the same plan: `projected.recommended_types` lists the types
apply will use, and the optional `projected.type_substitution` appears only when Laya's
types were replaced. A route-reviewed override (the evidence workbench's
`override_route_selector`) records `route_review` for its unit instead.

## Live feeds (workstream B1)

| Method | Path | Body / notes |
|--------|------|--------------|
| POST | `/api/feeds/refresh` | — force one synchronous poll cycle across all feeds; response `FeedRefreshResponse {events_ingested, feed_errors}`. **409** when no feed runs (`JEVCITY_FEED_MODE=mock` without `JEVCITY_CONTEXT_FEEDS=1`). **429** with `Retry-After` when the last run was less than 30 seconds ago: no outside request is made, because the public sources throttle an address that asks too often. |

Feeds (all free, no API key): Open-Meteo weather (flood-risk flag and advisory at
≥7.5 mm/h), USGS seismic (bbox-filtered M≥4.0), GDACS orange/red floods and
earthquakes within 300 km, ReliefWeb Pakistan disaster list. Every live source is
context only: its advisories feed the dashboard context strip and never create an
incident. Every advisory says so in data: `incident_inferred` is always `false`, and an
optional `location {lat, lon, place}` is filled only where the source record carries
coordinates or a place name (USGS: coordinates and `place`; GDACS: coordinates and
`country`); it is `null` for every other feed and is never geocoded or guessed. The `FeedManager` daemon polls on a jittered ~5-min cycle with a circuit
breaker (3 consecutive failures → hold open, probe after cooldown).

**Honest labeling (live mode):** Incident stream = manual reports only; traffic
synthetic (weather-modulated); Rescue 1122 CPS integration pending — no public
API. Station coords static until real GPS telemetry is available.

## Governance

| Method | Path | Notes |
|--------|------|-------|
| POST | `/api/incidents/{incident_id}/resolve` | `ResolveIncidentRequest {operator_id, reason, decision_id?}` (the first two are required; surrounding whitespace is trimmed and a blank value is **422**; `operator_id` ≤ 120 and `reason` ≤ 1000 chars after trimming, stored trimmed) → `ResolveIncidentResponse {incident_id, lifecycle: "resolved", released_resource_ids}` — closes the incident: lifecycle → `resolved`, every unit the pool holds for it → `available` (and the incident's `assigned_resource_ids` is cleared), so the unit can be dispatched to a new incident. An **`INCIDENT_RESOLVED`** audit entry (actor = `operator_id`, simulation-clock timestamp, released units in the reason) is written **before** anything changes (audit first, Invariant 7): if the write fails the response is **503** and the incident and units are untouched. **404** unknown incident, **409** already resolved. A resolved incident is not counted in `open_incident_count`, is skipped by policy re-optimisation, and its units no longer preview a route. What-If sandboxes never resolve anything. `POST /api/simulation/reset` still restores the whole pool `decision_id` is optional: the newest decision the person saw. When a newer one exists (another report, a new run that reused the incident id) the answer is **409** and nothing is closed |
| POST | `/api/overrides` | `OverrideRequest` → `OverrideApplyResponse {decision_id, override}` — the override is an immutable **new** decision (previous id keeps its original record); `decision_id` is the new OVERRIDE_ACTIVE record's id so clients can track the override chain. `operator_id` and `reason` required (**422** if empty, Invariant 7); `reason` ≤ 1000 chars (**422** above that: the audit entry's own 2000-char cap also holds the release and route notes appended to it, so an overlong reason is rejected as input, never as a **503**). **409** if the target decision was already superseded by a later override or re-optimisation (override the incident's current decision instead), and **503** if the audit write fails (the override is then not applied). Additive optional fields (enhancement 3): `cited_clause` (clause id or gap marker), `reason_code` (`POLICY_CLAUSE\|POLICY_GAP\|EXTERNAL_CONTEXT`) — both stored on the override record and the audit entry; API stays backward-compatible, dashboard enforces selection. Enhancement 4 friction: server classifies each override into `impact_tier` (`LOW\|HIGH\|BREAK_GLASS`); `HIGH` requires `impact_ack=true` + `context_code`, life-safety priority raises are `BREAK_GLASS` and require `break_glass=true` (each missing → **422**); `LOW` needs no extra fields. Tier, `context_code`, `break_glass` stored on record + audit entry. `new_priority` is honored only for `CHANGE_PRIORITY` (ignored for every other override type, so a stray value never escalates the impact tier). **`DISMISS_INCIDENT`** also resolves the incident and releases the units it holds, exactly as `/resolve` does and under the same audit-first rule: its single `OVERRIDE_APPLIED` audit entry (written before any change) names the released units, and a failed write is **503** with nothing changed. The dismissal's own decision record lists no assigned units and no `unit_review` (the earlier decisions keep them as history). An override of **any** type aimed at an already-resolved incident is **409**: its decisions still list the units it released, which may belong to another incident by now |
| POST | `/api/overrides/impact` | `ImpactPreviewRequest` → `ImpactPreviewResponse` — dry run, never mutates state/audit; returns `tier`, human-readable `warning` with projected impact (zone, priority delta, available recommended units), and `requires_*` flags the UI turns into controls (**404** unknown decision; **409** when the decision's incident is already resolved, as the same override would be) |
| POST | `/api/policy/position` | `PolicyPositionRequest {position: RESPONSE_TIME\|EQUITY\|ECO, reoptimise_active: bool}` → `PolicyPositionResponse {previous_position, position, objective_weights, affected_decisions, reoptimised}` — enhancement 2 policy sandbox. Switch applies to new decisions only unless `reoptimise_active=true` (then open incidents are re-decided and their units released/reassigned; 409 while Laya answers from AWS, because each case would take seconds); writes `POLICY_POSITION_SWITCHED` audit entry; position is runtime config and persists across `/api/simulation/start` and `/reset` (only an explicit switch changes it) |
| GET | `/api/audit/verify` | → `AuditVerifyResponse {ok, entry_count, broken_at}` — demo-liveness: recompute the full SHA-256 hash chain now; `broken_at` is the 1-based position of the first bad entry; read-only. With sign-in on it needs the `verify` permission |
| POST | `/api/simulation/laya-mode` | `LayaModeRequest {mode: mock\|cache\|live}` → `LayaModeResponse {previous_mode, mode}` — demo-liveness: hot-swap the Laya adapter at runtime; live loads lazily on the first decision (fail-closed routing unchanged). With the model on AWS, `live` starts it first, which can take up to 50 s after a quiet time; if it does not start, the answer is 503 and the mode stays as it was |
| POST | `/api/what-if/run` | `WhatIfRequest {scenario: remove_one_ambulance\|close_road\|second_emergency}` → `WhatIfResult` (`close_road` is accepted but reserved: it changes nothing in the sandbox yet, and the dashboard hides it). The dry run targets the newest **open** incident; **409** when there is none (no incident yet, or every incident resolved) |
| GET | `/api/what-if/{sandbox_id}/result` | stored sandbox result |

What-If results always carry `dry_run=true, audit_written=false, live_state_mutated=false`.
The dashboard has no What-If page any more. The two routes remain, and a What-If run is never stored in the
decision history.

## Product interface routes

Ten routes were added for the pages Decision History, Trust & Audit and Settings, and for sign-in. They are
all JSON. Their models are in `jevcity/schemas/history.py` and `jevcity/schemas/access.py`. "Signed in" means
any signed-in person, whatever the role; with sign-in off nobody needs to be signed in. The column "Takes" is
repeated for every route under "Permissions".

| Method | Path | Takes | Parameters | Response |
|--------|------|-------|------------|----------|
| GET | `/api/auth/me` | nothing | — | `AccessResponse {login_required, user, permissions, roles}` |
| POST | `/api/auth/login` | nothing | body `{username, password}` | `AccessResponse` and a session cookie |
| POST | `/api/auth/logout` | nothing | — | `AccessResponse` with `login_required: true`, and the cookie removed |
| GET | `/api/history/decisions` | signed in | the filters below, `limit` 1 to 500 (default 50), `offset` 0 to 1,000,000,000 | `HistoryListResponse {rows, total, limit, offset}`, newest stored first |
| GET | `/api/history/decisions/{uid}` | signed in | — | `HistoryDetail` |
| GET | `/api/analytics` | signed in | the filters below | `AnalyticsResponse` |
| GET | `/api/incidents/{incident_id}/checks` | signed in | — | `PolicyChecksResponse {incident_id, decision_id, checks}` |
| GET | `/api/audit/chain` | signed in | `limit` 1 to 500 (default 50), `offset` 0 to 1,000,000,000, `q` (up to 200 characters) | `ChainResponse {ok, entry_count, broken_at, checked_at, rows, total, newest_seen_missing}`, newest first; `ok`, `broken_at`, `checked_at` and the row `result` are `null` for a role without `verify` |
| POST | `/api/audit/verify-copy` | `verify` | optional body `{position}` (1 or more) | `CopyTestResponse` |
| GET | `/api/health` | signed in | — | `HealthResponse {status, checked_at, uptime_s, checks}` |

**Errors.** `404` an unknown `uid` or incident, or a chain position that does not exist. `409` for
`verify-copy` when the audit chain has no record. `422` a value that is not allowed (see the filters). `503` the
history file cannot be read, is behind, or was written by a newer version of the app. A history read first writes
the records that wait in memory. If that write failed, the read answers `503` with a sentence that says so, so a
page never looks complete when it is not. With sign-in on, `401` means nobody is signed in and `403` means the
role lacks the permission (see "Sign-in and permissions").

### The sign-in routes

- `GET /api/auth/me` answers everyone. With sign-in off it says `login_required: false`, lists every permission and
  the five roles, and has no `user`. With sign-in on and nobody signed in it says `login_required: true` and
  nothing else. When signed in it also gives `user {username, name, role}`, the person's `permissions` and the
  `roles` table. With sign-in off and `ADIP_API_TOKEN` set, it is `401` without the bearer token, as every other route.
- `POST /api/auth/login` takes `username` (1 to 64 characters) and `password` (1 to 256). It sets the cookie
  `jevcity_session`: HttpOnly, `SameSite=Strict`, path `/`, 12 hours, and `Secure` when the app sees `https`.
  A new sign-in ends the session that the browser had before. (In the public demo a session lasts 2 hours,
  and the end of a session, by signing out or by a new sign-in, is remembered only until the server restarts: a
  cookie that somebody saved works again after that, until it expires.) Answers: `401` wrong user name or password (one
  text for both, so the answer does not say which); `422` a body that is not a user name and a password; `413`
  a body over 8192 bytes; `429` too many failed tries, with `Retry-After`; `503` sign-in is busy, with
  `Retry-After: 2`; `404` when sign-in is off; `403` when the request is not from the same origin. The body of
  a `422` never repeats what was sent, so a password is never sent back.
- `POST /api/auth/logout` ends the session of the cookie. `404` when sign-in is off.
- All three answer with `Cache-Control: no-store`.

### Filters of the history list and the analytics

| Parameter | Values |
|-----------|--------|
| `type` | an incident type: `accident`, `fire`, `flood`, `traffic_spike` |
| `zone` | `north`, `south`, `east`, `west` or `central` |
| `policy` | what policy itself decided: `allowed`, `held`, `escalated` or `rejected`. A signature does not change it |
| `human` | `yes` for a record that a person signed, `no` for one that policy made |
| `status` | the state of the case: `open`, `closed` or `unfinished` (the run ended while it was open) |
| `origin` | `demo` (a run with simulated feeds), `live_feed` or `entered` (a person entered the report in a run with live feeds) |
| `run` | `current` for the records of this run only. Ids normally continue across runs, but they can repeat (an in-memory or replaced audit file, a replayed recording) |
| `from`, `to` | real dates `YYYY-MM-DD` (UTC) of the day the record was stored, both included |
| `q` | text, up to 200 characters, found in the decision id, incident id, unit ids, the name of the person who signed, the zone, the note and the road segment. `%` and `_` mean themselves |

A value that is not allowed, or a date that does not exist, is `422`. The analytics route has no `limit` or `offset`.

### The history rows and the record

- `HistoryRow` is one stored decision record. A signed override is a record of its own, so one case can have
  several rows. `policy_result` is what policy decided and stays the same after a signature. `decided_at` is simulated
  time, and `recorded_at` is the real time of storing. `incident_type` and `zone` are `null` for a report that could
  not be read. `latest` is true for the newest record of its case. `case_state` and `closed_how`
  (`responded`, `dismissed` or `closed_by_person`) are worked out when the row is read.
- `priority` has no `null`. For a rejected report, for a model failure that was held, and for a signature on such a
  case that sets no priority, it is the filler `LOW`, not a decided priority. A client must not show it as one.
- `GET /api/history/decisions/{uid}` returns the row, the full decision record, the incident, the reports and the
  results of their input checks (`validations`), the eight policy checks, the trip steps of the simulated units, every
  record of the case, when the case closed, and the audit entries that name a decision of the case, no newer than the
  newest audit hash that the run saw. The `checks` belong to the decision named in `checks_decision_id`: a signed
  override runs none, so it points to the policy decision before it. They are worked out with the input checks that
  existed when that decision was made, not with later ones. `audit_available` is false when the audit file is not the
  one that this run wrote to. The `uid` is `<run>.<decision id>`.
- The history is a convenience copy in an SQLite file. It is not tamper-evident: only the audit chain is.
  What-If and dry runs are never stored. The file is `JEVCITY_HISTORY_PATH`; by default it sits next to the audit
  file with `-history` in its name (`audit.db` becomes `audit-history.db`), and it is in memory when the audit is.

### Analytics

`AnalyticsResponse` counts and times the stored records that match the filters. Every time is in simulated
seconds, set by the simulation, and a value with no sample is `null`, never zero.

- `parts` (`report_to_decision`, `decision_to_dispatch`, `travel`, `on_scene`, `report_to_close`) and
  `travel_by_zone` cover only cases that had a simulated trip.
- `policy_checks` counts, for each of the eight checks, how often it passed, asked for a person, failed or did not
  apply, over the newest policy decision of each matching case.
- `by_priority` leaves out the cases that have no decided priority, so its sum can be below `cases`.
- `fairness` holds counts for each zone and no verdict. `enough_data` is true from `fairness_minimum` (30) cases
  in which a unit arrived. A rejected case and a report that could not be read are not counted.
- `units_now` counts units by type from the pool as it is now. The filters do not change it.

### Policy checks

`GET /api/incidents/{incident_id}/checks` gives the eight checks of the newest decision that policy made for the
incident, in the order of the guardrail. Each has `id`, `name`, `result` (`passed`, `review`, `failed` or
`not_applicable`), `detail` and `rule_id`. A check that policy did not reach is `not_applicable`. A signed override
runs no checks, so the answer names the policy decision that the checks belong to. With no policy decision yet, it
is `200` with no `decision_id` and no checks. An unknown incident is `404`.

### The audit chain and the test on a copy

- `GET /api/audit/chain` recalculates every hash on every call, then returns one page, newest first. Each row has
  `position` (the place in the chain, not in the filtered list), the entry (or `null` when its stored record can no
  longer be read), the `entry_id` (`null` for a damaged row that has no stored id) and `result`: `ok`, `broken`, or
  `after_break` (an earlier record is broken, so this one cannot be proven). The check is part of the `verify`
  permission: for a role without it (the Operator), the check does not run, and `ok`, `broken_at`, `checked_at` and
  every `result` are `null` ("not checked"); the rows, `entry_count` and `total` are still sent. `q` finds the record number, the record
  id, the action, the actor, the decision id and the incident id. It does not search the reason text.
- `newest_seen_missing` is true when the newest audit hash that the history has seen is not in the audit file: records
  were removed from the end, or the file was replaced. `ok` says only that the records that are there are
  unchanged. It cannot show that records at the end are gone, and `newest_seen_missing` can. Trust & Audit then shows
  "Records missing". The current run always counts. Earlier runs count only when the audit log is a file.
- `POST /api/audit/verify-copy` changes the `reason` of one record in a copy in memory, checks the copy, and says
  whether the change was found. The stored records are only read. Without a body it uses the middle record.
  `detected` is true only when the real chain is intact up to that record and the copy breaks there.
  `real_chain_ok` says whether the real chain is intact.

### What the audit log holds

| Action | Actor | Written |
|---|---|---|
| `DECISION_EMITTED` | `system` | right after an automatic decision takes effect |
| `REPORT_REJECTED` | `system` | when a new report on an accepted incident cannot be read; the case stays as it was |
| `OVERRIDE_APPLIED` | the person | before the override takes effect; `new_decision_id` is the id of the record it creates |
| `INCIDENT_RESOLVED` | the person, or `system` | before a person's close takes effect; by `system` when the simulated response ends the case |
| `VISION_ATTACHED` | the person, or `system` | before the picture is attached |
| `POLICY_POSITION_SWITCHED` | the person | right after the switch |
| `LAYA_MODE_SWITCHED`, `VISION_MODE_SWITCHED` | the person | right after a switch that changed the mode |
| `SESSION_ENDED` | the person | when Start or Reset drops open cases or units in use; the reason lists them |
| `RECORDS_LOST` | `system` | before the first good write after a failed one; the reason names the entries that could not be written |

Pause, resume, the speed, and added test reports are not logged as actions. `timestamp` is the time in the
simulation. `recorded_at` is the real time of the write (UTC); it is `null` in entries older than this field.
`before_state` is the state of the case before the action.

### Health

`GET /api/health` returns `status` (`ok`, or `degraded` when any check failed), `checked_at` (UTC), `uptime_s`
(seconds since the server created the app) and these checks: API, Audit chain writes (the result of the last audit
write, and whether the audit file still holds the newest record that the history saw), Decision history (saved,
waiting or dropped records, and whether the file can be used), Policy engine (rules version and position), Laya mode
(with live mode selected, it says the model loads when it first answers), Data feeds and Simulation clock. With
simulated feeds the feed check says so, and with `JEVCITY_CONTEXT_FEEDS=1` it also counts the public sources that answer. With live feeds it says how many feeds answer, names those that do not,
and says when the feed loop is not running. The state of each feed is also in `GET /api/feeds`.

## Sign-in and permissions

Sign-in is off by default. Then the API is an open demo, or is protected by `ADIP_API_TOKEN` alone, as before.

`JEVCITY_LOGIN=1` turns it on. `0`, an empty value or no value leaves it off, and any other value stops the
start-up with an error that names the variable. With it on:

- Every `/api` request needs a session cookie or the service token (`Authorization: Bearer`, valid only when
  `ADIP_API_TOKEN` is set). The service token has every permission. Without either, the answer is `401`
  (`sign in required`), except for the three `/api/auth` routes.
- Every route has a row in `ROUTES` (`jevcity/api/access.py`), and a route without a row is refused with `403`,
  also for the service token. A route that needs a permission answers `403` (`your role does not have the
  '<permission>' permission`) when the role lacks it. The check runs before the body is validated.
- A write that uses the cookie, and login and logout, must come from the same origin: `Sec-Fetch-Site:
  same-origin`, or, when the browser sends none, an `Origin` that equals `Host`. Otherwise `403`
  (`cross-site request refused`). A request with the service token needs neither.
- With sign-in off and no token (the open demo), CORS allows only `http://localhost:5173` and `http://127.0.0.1:5173`,
  and a write that a browser sends for another site is `403` (`cross-site request refused`): `Sec-Fetch-Site:
  cross-site`, or an `Origin` that is neither the host of the app nor one of those two. A request with neither header
  (curl, a script) works as before. The Vite dev server must run on port 5173; its proxy forwards the `Origin` of the
  page, so any other port is refused for writes. Reads are not refused, but the other page cannot read
  the answer.
- The accounts are made on the command line, not over HTTP (see `USER_GUIDE.md`). The file is
  `JEVCITY_ACCOUNTS_PATH`, default `jevcity/audit/accounts.db`, readable by its owner only.
- The audit entry of an override, a close and a policy position switch names the signed-in user. The bodies of
  an override and a close still have to hold a non-empty `operator_id`, which the server replaces. With the service
  token the given name is kept (a policy switch then names `operator`).
- `/docs`, `/redoc` and `/openapi.json` are off.
- The failed-sign-in throttle (5 tries for one client and user name, 20 for one client, in 5 minutes) is separate
  from the request limit. It lives in the memory of one process.

### Roles

| Role | Permissions |
|------|-------------|
| Administrator (`admin`) | all six |
| Manager (`manager`) | all six |
| Operator (`operator`) | `report`, `resolve` |
| Reviewer (`reviewer`) | `decide`, `verify` |
| Auditor (`auditor`) | `verify` |

`report`: report an incident and add an image to one. `decide`: sign a decision (approve, change, reject, or ask for
another check). `resolve`: close an incident. `policy`: change the policy position. `simulate`: control the
simulation, the AI modes and the feeds. `verify`: run the checks of the audit chain. A reject is the override
`DISMISS_INCIDENT`, which also closes the incident, so a role with `decide` can close an incident without `resolve`.

### Permissions

"Signed in" is any signed-in person. A route marked "nothing" can be reached without a session.

| Method | Path | Takes |
|--------|------|-------|
| GET | `/api/auth/me` | nothing |
| POST | `/api/auth/login` | nothing |
| POST | `/api/auth/logout` | nothing |
| GET | `/api/state` | signed in |
| GET | `/api/dashboard` | signed in |
| GET | `/api/incidents` | signed in |
| GET | `/api/incidents/{incident_id}` | signed in |
| GET | `/api/incidents/{incident_id}/routes/{resource_id}` | signed in |
| GET | `/api/incidents/{incident_id}/checks` | signed in |
| GET | `/api/decisions` | signed in |
| GET | `/api/decisions/{decision_id}` | signed in |
| GET | `/api/resources` | signed in |
| GET | `/api/feeds` | signed in |
| GET | `/api/what-if/{sandbox_id}/result` | signed in |
| GET | `/api/images/{image_id}/facts` | signed in |
| GET | `/api/images/{image_id}/raw` | signed in |
| GET | `/api/history/decisions` | signed in |
| GET | `/api/history/decisions/{uid}` | signed in |
| GET | `/api/analytics` | signed in |
| GET | `/api/health` | signed in |
| GET | `/api/audit` | signed in |
| GET | `/api/audit/chain` | signed in |
| GET | `/api/audit/verify` | `verify` |
| POST | `/api/audit/verify-copy` | `verify` |
| POST | `/api/overrides/impact` | signed in (a dry preview, nothing is stored) |
| POST | `/api/simulation/incident` | `report` |
| POST | `/api/images` | `report` |
| POST | `/api/incidents/{incident_id}/images` | `report` |
| POST | `/api/overrides` | `decide` |
| POST | `/api/incidents/{incident_id}/resolve` | `resolve` |
| POST | `/api/policy/position` | `policy` |
| POST | `/api/simulation/start` | `simulate` |
| POST | `/api/simulation/pause` | `simulate` |
| POST | `/api/simulation/resume` | `simulate` |
| POST | `/api/simulation/reset` | `simulate` |
| POST | `/api/simulation/execution` | `simulate` |
| POST | `/api/simulation/bad-data` | `simulate` |
| POST | `/api/simulation/sybil` | `simulate` |
| POST | `/api/simulation/second-emergency` | `simulate` |
| POST | `/api/simulation/laya-mode` | `simulate` |
| POST | `/api/vision/mode` | `simulate` |
| POST | `/api/what-if/run` | `simulate` (a dry run on the live state under the lock) |
| POST | `/api/feeds/refresh` | `simulate` |

## Limits of the guard

`/api/*` runs through one guard, in this order: a body over its limit is `413` (64 KiB for every JSON route; `POST
/api/images` has `JEVCITY_MAX_BODY_BYTES`, default 10 MiB). A declared `Content-Length` over the limit is refused
at once. A chunked body, or one whose length is wrong, is counted while the route reads it and stops at the first
byte over the limit. Then the request limit `JEVCITY_RATE_LIMIT` (default 180 requests a minute for each client address)
is `429` with `Retry-After`; then sign-in or the bearer token. `JEVCITY_RATE_LIMIT=0` turns the limit off. One open
dashboard uses about 42 requests a minute. The client address is `request.client.host`, so behind a proxy the
server that runs the app has to set it from the proxy.

## Polling payload (`GET /api/state`)

```json
{
  "simulated_time": "2026-09-27T10:00:00+00:00",
  "running": true,
  "session_seed": 42,
  "scenario_seed": 7,
  "incident_count": 3,
  "decision_count": 3,
  "open_incident_count": 3,
  "available_resources": {"ambulance": 5, "fire_truck": 3, "...": 0},
  "laya_mode": "mock",
  "last_laya_status": "ok",
  "vision_mode": "mock",
  "audit_write_failed": false
}
```

`audit_write_failed` (optional, default `false`): turns `true` while the append-only
audit log rejects a write (engine catches the error instead of 500-ing); the dashboard
shows the AUDIT WRITE FAILED banner. Cleared by the next successful write or `/api/simulation/reset`.

`last_laya_status` is the status of the last decision that asked Laya, counted only from decisions made after the
last switch of the Laya mode: right after `POST /api/simulation/laya-mode` changes the mode it is `null`, until the next
decision in the new mode.

`GET /api/dashboard` wraps the object above under `state` alongside the four list
slices (`incidents`, `decisions`, `resources`, `audit`), contract in
`schemas/dashboard_payload.json`; slices are byte-identical to the standalone
endpoints (asserted in `test_dashboard_bundle_matches_single_endpoints`).

## Errors

- `404` unknown incident/decision/sandbox/override target, or unknown unit on a route preview
- `409` an image upload when the store is full and every stored image is cited by an incident; What-If with no open incident (none yet, or all resolved); resolve, any override, an override impact preview, or bad-data injection aimed at an already-resolved incident
- `422` schema violations (empty override actor/reason, blank resolve actor/reason, override reason over 1000 chars, bad enums, out-of-range fields, `source_id` over 64 chars). The body is always `{"detail": [...]}` with at most 20 entries, and each entry has only `type`, `loc` and `msg`: the rejected input is never sent back, so the answer stays small. `NaN`, `Infinity` and `-Infinity`, a lone surrogate in a string and very deep nesting are rejected with 422, never a 500
- `503` an operator action (override, resolve, evidence attach) could not be audited, so it was not applied. A stored file that is locked or damaged gives `503` too, with a message to try again. Also a history read when the history file is behind or unreadable, and a sign-in when sign-in is busy
- `401` no valid bearer token (sign-in off and `ADIP_API_TOKEN` set), or nobody is signed in (sign-in on)
- `403` the role lacks the permission, the request is cross-site, or the route has no row in `ROUTES` (sign-in on)
- `413` a body over 64 KiB (a picture upload: over `JEVCITY_MAX_BODY_BYTES`), or a sign-in body over 8192 bytes
- `429` over the request limit (180 a minute for each client address by default), or too many failed sign-ins. Both send `Retry-After`

## Dashboard UI states (contract for Phase 5 React build)

`laya_unavailable · laya_timeout · laya_invalid_output · laya_blocked_by_policy ·
laya_fallback_used` — derived from `decision.laya.status` + `matched_rules`
(`R-LAYA-*` prefixes) + `final_decision_source`.

## Assigned road route preview (legacy React map)

`GET /api/incidents/{incident_id}/routes/{resource_id}` is an additive, read-only
endpoint for a currently assigned or busy resource on an active incident.
The server sends coordinates to an operator-configured OSRM driving endpoint
(`JEVCITY_OSRM_URL`, e.g. an approved self-hosted service). There is no default
external provider. Do not configure a third-party provider for sensitive
incident locations without authorization. A preview gets 5 s in total and an answer of
at most 4 MB, and it shares the 30 s pause with the decisions: after a failure of the
router the preview answers `unavailable` at once instead of asking again. A router
answer that says a point is off its road map (`400 NoSegment`) or that no route exists
(`NoRoute`) is a real answer, not a failure: it does not start the pause.

The result selects the lowest estimated duration among returned alternatives
for that unit; it does not claim a globally fastest route or reassign resources.
It returns GeoJSON longitude/latitude geometry, metres, seconds, position source,
number of alternatives, or an explicit unavailable reason. Mock coordinates
are illustrative and match map markers; live mode uses recorded station and
incident coordinates, not vehicle GPS. Missing live coordinates, stale
assignments and provider failures never produce a fabricated straight line.
The original React dashboard draws persistent routes for the selected incident.
This endpoint is separate from the v5 workbench's simulated topology planner.
No dispatch, allocation, audit or guardrail behavior is changed.
