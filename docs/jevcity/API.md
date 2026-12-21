# JevCity API (plan §5 — frozen endpoint list)

Base: `http://localhost:8200` · run: `uvicorn jevcity.api.app:app --port 8200`
JSON Schema exports (dashboard contract): `schemas/*.json` via `python -m jevcity.schemas.export`.

The 16 plan-frozen endpoints below are unchanged; **additive** endpoints (16 in
total, counting the feed, vision, assigned road-route preview and incident-resolve routes) were added.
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
32 routes total (16 frozen + 16 additive), ledger asserted in
`tests/jevcity/test_audit_phase4.py::FROZEN_ROUTES`. Live feeds (workstream B1,
additive): `GET /api/feeds` — feed health + weather snapshot + advisories;
`POST /api/feeds/refresh` — force one poll cycle. Env `JEVCITY_FEED_MODE=mock|live`
(live wires the Peshawar fleet, resets the sim clock to wall-clock UTC, and
starts a 5-min `FeedManager` daemon). Feeds hit free no-key public APIs only
(Open-Meteo, USGS, GDACS, ReliefWeb). Workstream B2: `SimulationIncidentRequest`
gains optional `lat`/`lon` (None → zone-centroid + jitter); `IncidentRecord` and
`Resource` responses gain `lat`/`lon` (live: station coords; mock: centroid).
Vision-evidence routes
(5 additive, beyond the plan): `POST /api/images` (JSON base64 upload, ≤ 5 MB,
PNG/JPEG/WebP by magic bytes, extraction runs synchronously in the request),
`GET /api/images/{image_id}/facts`, `GET /api/images/{image_id}/raw`
(original bytes for dashboard thumbnails; 404 if evicted from the in-memory
store), `POST /api/incidents/{incident_id}/images`
(attach — evidence on the incident record + `VISION_ATTACHED` audit entry),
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
| GET | `/api/incidents/{incident_id}` | `IncidentResponse` (incident + validation + latest decision) |
| GET | `/api/incidents/{incident_id}/routes/{resource_id}` | `RoutePreview` — read-only assigned road-route preview (optional provider). **404** for an unknown incident or an unknown `resource_id`; a known unit that is not assigned to the incident answers **200** with `status: "unavailable"` and a reason |
| GET | `/api/decisions` | `DecisionListResponse` |
| GET | `/api/decisions/{decision_id}` | `DecisionRecord` (includes optional `lineage` block — evidence terms, decisive clause, expression; enhancement 3) |
| GET | `/api/resources` | `ResourceListResponse` — every row carries `availability_source: "simulation"` (unit status and availability are simulated; no dispatch or vehicle-location feed is connected), so a client can label it. The dashboard bundle's `resources` slice carries it too |
| GET | `/api/audit?limit=100` | `AuditListResponse` — entries newest-first |
| GET | `/api/dashboard?audit_limit=100` | `DashboardPayload` — combined poll bundle: `state` + `incidents` + `decisions` + `resources` + `audit` in one response (optimization: 5 round trips → 1) |
| GET | `/api/feeds` | `FeedsResponse` — live-feed health (per-feed ok/fail/counts), current weather snapshot, latest ReliefWeb advisories (workstream B1; empty when `JEVCITY_FEED_MODE=mock`) |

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

All control responses: `SimulationActionResponse {ok, incident_id, decision_ids}`.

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
score. Road times come from one OSRM `table` request per decision (1 s timeout, cached
per trip, 30 s pause after a connection failure), are free-flow estimates without live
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
| POST | `/api/feeds/refresh` | — force one synchronous poll cycle across all feeds; response `FeedRefreshResponse {events_ingested, feed_errors}`. **409** when `JEVCITY_FEED_MODE=mock`. |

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
| POST | `/api/incidents/{incident_id}/resolve` | `ResolveIncidentRequest {operator_id, reason}` (both required; surrounding whitespace is trimmed and a blank value is **422**; `operator_id` ≤ 120 and `reason` ≤ 1000 chars after trimming, stored trimmed) → `ResolveIncidentResponse {incident_id, lifecycle: "resolved", released_resource_ids}` — closes the incident: lifecycle → `resolved`, every unit the pool holds for it → `available` (and the incident's `assigned_resource_ids` is cleared), so the unit can be dispatched to a new incident. An **`INCIDENT_RESOLVED`** audit entry (actor = `operator_id`, simulation-clock timestamp, released units in the reason) is written **before** anything changes (audit first, Invariant 7): if the write fails the response is **503** and the incident and units are untouched. **404** unknown incident, **409** already resolved. A resolved incident is not counted in `open_incident_count`, is skipped by policy re-optimisation, and its units no longer preview a route. What-If sandboxes never resolve anything. `POST /api/simulation/reset` still restores the whole pool |
| POST | `/api/overrides` | `OverrideRequest` → `OverrideApplyResponse {decision_id, override}` — the override is an immutable **new** decision (previous id keeps its original record); `decision_id` is the new OVERRIDE_ACTIVE record's id so clients can track the override chain. `operator_id` and `reason` required (**422** if empty, Invariant 7); `reason` ≤ 1000 chars (**422** above that: the audit entry's own 2000-char cap also holds the release and route notes appended to it, so an overlong reason is rejected as input, never as a **503**). **409** if the target decision was already superseded by a later override or re-optimisation (override the incident's current decision instead), and **503** if the audit write fails (the override is then not applied). Additive optional fields (enhancement 3): `cited_clause` (clause id or gap marker), `reason_code` (`POLICY_CLAUSE\|POLICY_GAP\|EXTERNAL_CONTEXT`) — both stored on the override record and the audit entry; API stays backward-compatible, dashboard enforces selection. Enhancement 4 friction: server classifies each override into `impact_tier` (`LOW\|HIGH\|BREAK_GLASS`); `HIGH` requires `impact_ack=true` + `context_code`, life-safety priority raises are `BREAK_GLASS` and require `break_glass=true` (each missing → **422**); `LOW` needs no extra fields. Tier, `context_code`, `break_glass` stored on record + audit entry. `new_priority` is honored only for `CHANGE_PRIORITY` (ignored for every other override type, so a stray value never escalates the impact tier). **`DISMISS_INCIDENT`** also resolves the incident and releases the units it holds, exactly as `/resolve` does and under the same audit-first rule: its single `OVERRIDE_APPLIED` audit entry (written before any change) names the released units, and a failed write is **503** with nothing changed. The dismissal's own decision record lists no assigned units and no `unit_review` (the earlier decisions keep them as history). An override of **any** type aimed at an already-resolved incident is **409**: its decisions still list the units it released, which may belong to another incident by now |
| POST | `/api/overrides/impact` | `ImpactPreviewRequest` → `ImpactPreviewResponse` — dry run, never mutates state/audit; returns `tier`, human-readable `warning` with projected impact (zone, priority delta, available recommended units), and `requires_*` flags the UI turns into controls (**404** unknown decision; **409** when the decision's incident is already resolved, as the same override would be) |
| POST | `/api/policy/position` | `PolicyPositionRequest {position: RESPONSE_TIME\|EQUITY\|ECO, reoptimise_active: bool}` → `PolicyPositionResponse {previous_position, position, objective_weights, affected_decisions, reoptimised}` — enhancement 2 policy sandbox. Switch applies to new decisions only unless `reoptimise_active=true` (then open incidents are re-decided and their units released/reassigned); writes `POLICY_POSITION_SWITCHED` audit entry; position is runtime config and persists across `/api/simulation/start` and `/reset` (only an explicit switch changes it) |
| GET | `/api/audit/verify` | → `AuditVerifyResponse {ok, entry_count, broken_at}` — demo-liveness: recompute the full SHA-256 hash chain now; `broken_at` is the 1-based position of the first bad entry; read-only |
| POST | `/api/simulation/laya-mode` | `LayaModeRequest {mode: mock\|cache\|live}` → `LayaModeResponse {previous_mode, mode}` — demo-liveness: hot-swap the Laya adapter at runtime; live loads lazily on the first decision (fail-closed routing unchanged) |
| POST | `/api/what-if/run` | `WhatIfRequest {scenario: remove_one_ambulance\|close_road\|second_emergency}` → `WhatIfResult` (`close_road` is accepted but reserved: it changes nothing in the sandbox yet, and the dashboard hides it). The dry run targets the newest **open** incident; **409** when there is none (no incident yet, or every incident resolved) |
| GET | `/api/what-if/{sandbox_id}/result` | stored sandbox result |

What-If results always carry `dry_run=true, audit_written=false, live_state_mutated=false`.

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

`GET /api/dashboard` wraps the object above under `state` alongside the four list
slices (`incidents`, `decisions`, `resources`, `audit`), contract in
`schemas/dashboard_payload.json`; slices are byte-identical to the standalone
endpoints (asserted in `test_dashboard_bundle_matches_single_endpoints`).

## Errors

- `404` unknown incident/decision/sandbox/override target, or unknown unit on a route preview
- `409` What-If with no open incident (none yet, or all resolved); resolve, any override, an override impact preview, or bad-data injection aimed at an already-resolved incident
- `422` schema violations (empty override actor/reason, blank resolve actor/reason, override reason over 1000 chars, bad enums, out-of-range fields, `source_id` over 64 chars). The body is always JSON-safe `{"detail": [...]}`: `NaN`, `Infinity` and `-Infinity` in a request are rejected with 422 and echoed back as strings, never a 500
- `503` an operator action (override, resolve, evidence attach) could not be audited, so it was not applied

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
incident locations without authorization.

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
