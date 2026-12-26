# Milestone 3A — Route and fleet preview

This read-only research increment extends the existing Operations workspace. It does not change the engine's local-first or eco allocator, Laya prompts, safety gates, audit chain or approved assignments.

## Run

Start `uv run python -m evidence_workbench serve --mode mock --port 8213` (or use `--mode live` on supported Apple Silicon). In Operations, select an incident under Resource & route planner, choose simulated congestion, and compare units. Enter an actual road ID returned by the preview to test a hypothetical closure. A road closure here applies only to the preview, not the live simulation or other routes. Existing assignments are displayed, not replaced.

With the server running and no concurrent operator activity, in a separate terminal:

```
uv run python -m evidence_workbench.routing --port 8213 --output evidence_workbench/proof-output/route-normal.json
uv run python -m evidence_workbench.routing --port 8213 --congestion 4 --output evidence_workbench/proof-output/route-heavy.json
uv run python -m pytest -q evidence_workbench/test_routing.py
uv run pytest -q tests/jevcity
```

Reports refuse to overwrite existing output. The probe compares dashboard snapshots before/after; it is not a concurrency proof or a real-world accuracy test. If the snapshot changes, rerun on a quiescent session with a new filename.

## Model assumptions

The road graph is parsed from `dashboard/src/data/peshawarRoads.ts` at runtime. OpenStreetMap © OpenStreetMap contributors (ODbL), https://www.openstreetmap.org/copyright. No extra map download or dependency. Coordinates use the existing renderer's projection. Only exact shared vertices join. They are rounded to whole metres, so two different points less than a metre apart can still be joined. The original dataset lacks turn restrictions, access rules, directionality and grade separation. All edges are treated as bidirectional. No route is claimed to be drivable. Unconnected routes or snaps beyond 1.5 km return an explicit failure; no beeline route is invented. Dashed connectors are separate, approximate access costs at assumed 15 km/h, not road paths. Mock fleet units lacking coordinates use zone centroids. Congestion 1–4 is an assumed multiplier (local roads affected more than trunk roads); speeds are illustrative, not observed limits. The result is **simulated cost**, not real travel time.

Primary compatibility is a research rule (accident→ambulance, fire→fire truck, flood→flood response, traffic spike→traffic management); it is not a substitute for medical or dispatch judgment. Only available compatible units are ranked; existing assigned/busy units linked to the incident are displayed separately. No new best preview for low-priority or already assigned incidents. No fallback allocation, multi-unit scheduling or reservation is implemented. Comparisons use local-first among the same primary resource type, not a replay of the whole production policy. Rankings are not dispatch instructions. Real deployment would require independently validated routing data and expert review.

## Tests

Fixtures cover distance-vs-cost, hypothetical closure, disconnection, snap bounds, congestion, compatibility, assignment preservation, read-only snapshot behavior, API input/Host checks and aggregate summary. Actual road connectivity and browser interactions require running in the repository. The UI offers a recomputable JSON link; it is not an immutable audit record. The probe saves a snapshot-bound research report, not a production decision.

## Milestone 3A topology correction

Until 2026-12-26 the UI generator dropped short segments and simplified the vertices, so that dataset was unsuitable for reliable connectivity. It now keeps every vertex, rounded to whole metres, but it has only the main roads. A separate raw Overpass import uses shared OSM node IDs and includes residential, service, unclassified, living-street and link roads. Distinct node IDs are never joined solely because their coordinates coincide. Missing references and partial Overpass responses fail validation. No artificial bridges are added. Restricted access tags are screened, but legal directionality, turns and other restrictions remain unmodeled. All edges are still bidirectional for simulation only.

```
uv run python -m evidence_workbench.road_network --fetch
uv run python -m evidence_workbench.road_network --inspect
```

The explicit fetch contacts a public Overpass endpoint and preserves the exact response in ignored `proof-output/peshawar-road-network.json`. If fetching is unavailable, export raw Overpass JSON (ways with node IDs plus all referenced nodes) and run `--import-file /path/to/overpass.json`. Never overwrite an existing extract implicitly. Restart the app after importing. The route endpoint prefers the raw topology when present, otherwise exposes `rounded_visual_geometry` as a legacy fallback. A malformed raw extract fails rather than silently falling back. `graph_source`, topology and route-outcome counts appear in evidence. Raw source data is OpenStreetMap © contributors, ODbL. Keep provenance and attribution; do not commit the raw download without reviewing license obligations and size. No real emergency navigation.
