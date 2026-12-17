# JevCity API (plan §5 — frozen endpoint list)

Base: `http://localhost:8200` · run: `uvicorn jevcity.api.app:app --port 8200`
JSON Schema exports (dashboard contract): `schemas/*.json` via `python -m jevcity.schemas.export`.

The 16 plan-frozen endpoints below are unchanged; **additive** endpoints (15 in
total, counting the feed, vision and assigned road-route preview routes) were added.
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
31 routes total (16 frozen + 15 additive), ledger asserted in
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

## Reads

| Method | Path | Response model |
|--------|------|----------------|
| GET | `/api/state` | `StatePayload` — dashboard polls every 1–2 s |
| GET | `/api/incidents` | `IncidentListResponse` |
| GET | `/api/incidents/{incident_id}` | `IncidentResponse` (incident + validation + latest decision) |
| GET | `/api/incidents/{incident_id}/routes/{resource_id}` | `RoutePreview` — read-only assigned road-route preview (optional provider) |
| GET | `/api/decisions` | `DecisionListResponse` |
| GET | `/api/decisions/{decision_id}` | `DecisionRecord` (includes optional `lineage` block — evidence terms, decisive clause, expression; enhancement 3) |
| GET | `/api/resources` | `ResourceListResponse` |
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
| POST | `/api/simulation/incident` | `{incident_type, zone, severity?, source_id?, notes?, multi_report?}` |
| POST | `/api/simulation/bad-data` | `{mode: missing_fields\|out_of_range\|conflicting_reports\|adversarial_notes, target_incident_id?}` |
| POST | `/api/simulation/sybil` | `{incident_type?, zone?, severity?, reports? 2–10}` — Sybil flood: honest seed + N fabricated reports from fake identities; response `{ok, incident_id, fake_sources, decision_ids}` (enhancement 1) |
| POST | `/api/simulation/second-emergency` | `{incident_type?, zone?}` |

All control responses: `SimulationActionResponse {ok, incident_id, decision_ids}`.

## Unit selection reasons (`DecisionRecord.unit_review`)

`unit_review` is `null` when allocation was not evaluated, for example a case held for
human review. Otherwise it is
`{units, unavailable_types, ranking, position_source, fallback_reason}`:

- `units`: every unit of the requested types, each with `resource_id`, `type`, `zone`,
  `status` (when the choice was made), `selected`, `reason_code`, `reason` and
  `estimated_travel_s` (only when units were ranked by road time).
- `unavailable_types`: requested types that had no available unit.
- `ranking`: `road_time`, `zone_then_id` or `eco_score`; `null` when nothing was
  dispatched or an operator override set the assignment.
- `position_source`: for `road_time`, `simulation` (mock-mode marker positions) or
  `station_and_report`.
- `fallback_reason`: for `zone_then_id`, why road time was not used.

With `JEVCITY_OSRM_URL` set, the allocator takes the free unit with the shortest
estimated road time, then the lowest unit ID; units without an estimate rank last.
Without a router, or when it gives no usable answer, it takes a free unit in the
incident's zone, then the lowest unit ID. The ECO position always takes the highest eco
score. Road times come from one OSRM `table` request per decision (1 s timeout, cached
per trip, 30 s pause after a connection failure), are free-flow estimates without live
traffic, and are computed from simulated or static station positions, not live GPS.
Unit availability is simulated. An operator override that assigns a unit records
`operator_override` or `route_review` for it instead of an allocator reason.

## Live feeds (workstream B1)

| Method | Path | Body / notes |
|--------|------|--------------|
| POST | `/api/feeds/refresh` | — force one synchronous poll cycle across all feeds; response `FeedRefreshResponse {events_ingested, feed_errors}`. **409** when `JEVCITY_FEED_MODE=mock`. |

Feeds (all free, no API key): Open-Meteo weather (flood-risk flag and advisory at
≥7.5 mm/h), USGS seismic (bbox-filtered M≥4.0), GDACS orange/red floods and
earthquakes within 300 km, ReliefWeb Pakistan disaster list. Every live source is
context only: its advisories feed the dashboard context strip and never create an
incident. The `FeedManager` daemon polls on a jittered ~5-min cycle with a circuit
breaker (3 consecutive failures → hold open, probe after cooldown).

**Honest labeling (live mode):** Incident stream = manual reports only; traffic
synthetic (weather-modulated); Rescue 1122 CPS integration pending — no public
API. Station coords static until real GPS telemetry is available.

## Governance

| Method | Path | Notes |
|--------|------|-------|
| POST | `/api/overrides` | `OverrideRequest` → `OverrideApplyResponse {decision_id, override}` — the override is an immutable **new** decision (previous id keeps its original record); `decision_id` is the new OVERRIDE_ACTIVE record's id so clients can track the override chain. `operator_id` and `reason` required (**422** if empty, Invariant 7). **409** if the target decision was already superseded by a later override or re-optimisation (override the incident's current decision instead), and **503** if the audit write fails (the override is then not applied). Additive optional fields (enhancement 3): `cited_clause` (clause id or gap marker), `reason_code` (`POLICY_CLAUSE\|POLICY_GAP\|EXTERNAL_CONTEXT`) — both stored on the override record and the audit entry; API stays backward-compatible, dashboard enforces selection. Enhancement 4 friction: server classifies each override into `impact_tier` (`LOW\|HIGH\|BREAK_GLASS`); `HIGH` requires `impact_ack=true` + `context_code`, life-safety priority raises are `BREAK_GLASS` and require `break_glass=true` (each missing → **422**); `LOW` needs no extra fields. Tier, `context_code`, `break_glass` stored on record + audit entry. `new_priority` is honored only for `CHANGE_PRIORITY` (ignored for every other override type, so a stray value never escalates the impact tier) |
| POST | `/api/overrides/impact` | `ImpactPreviewRequest` → `ImpactPreviewResponse` — dry run, never mutates state/audit; returns `tier`, human-readable `warning` with projected impact (zone, priority delta, available recommended units), and `requires_*` flags the UI turns into controls (**404** unknown decision) |
| POST | `/api/policy/position` | `PolicyPositionRequest {position: RESPONSE_TIME\|EQUITY\|ECO, reoptimise_active: bool}` → `PolicyPositionResponse {previous_position, position, objective_weights, affected_decisions, reoptimised}` — enhancement 2 policy sandbox. Switch applies to new decisions only unless `reoptimise_active=true` (then open incidents are re-decided and their units released/reassigned); writes `POLICY_POSITION_SWITCHED` audit entry; position is runtime config and persists across `/api/simulation/start` and `/reset` (only an explicit switch changes it) |
| GET | `/api/audit/verify` | → `AuditVerifyResponse {ok, entry_count, broken_at}` — demo-liveness: recompute the full SHA-256 hash chain now; `broken_at` is the 1-based position of the first bad entry; read-only |
| POST | `/api/simulation/laya-mode` | `LayaModeRequest {mode: mock\|cache\|live}` → `LayaModeResponse {previous_mode, mode}` — demo-liveness: hot-swap the Laya adapter at runtime; live loads lazily on the first decision (fail-closed routing unchanged) |
| POST | `/api/what-if/run` | `WhatIfRequest {scenario: remove_one_ambulance\|close_road\|second_emergency}` → `WhatIfResult` (`close_road` is accepted but reserved: it changes nothing in the sandbox yet, and the dashboard hides it) |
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

- `404` unknown incident/decision/sandbox/override target
- `409` What-If with no incidents yet
- `422` schema violations (empty override actor/reason, bad enums, out-of-range fields)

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
