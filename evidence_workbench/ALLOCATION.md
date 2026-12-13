# Milestone 6B — reviewed route-aware primary allocation

## Scope

This is an opt-in simulated allocation strategy (`serve --route-aware`). The default launcher retains the original engine allocator. Automatic approvals, legacy applications, ECO/EQUITY policy, Laya inference, existing datasets and earlier experiments are unchanged. Route-aware mode only accepts a current `HOLD_FOR_HUMAN` record, a valid unresolved incident without an assignment, MEDIUM/HIGH/CRITICAL priority, RESPONSE_TIME policy and exactly one recommended resource type matching the incident's primary type. Unsupported cases and unavailable/disconnected routes are rejected, not silently assigned by a fallback. A route of zero road distance can be a valid same-position assignment; it is not proof of motion.

## Workflow and audit

1. The workbench loads OSM topology by shared node IDs; missing topology prevents opt-in startup. The graph is held for the session; restart to change the dataset. No live traffic or route closures are used for assignment: congestion is fixed at 1.0 and the closure list is empty. Other route-preview controls are research-only.
2. The review endpoint calculates all compatible available primary routes using the existing Dijkstra planner and its assumed speeds/connectors. The minimum estimated minutes wins; ties break by resource ID. It also computes the original override's first-ID baseline on the same fleet state.
3. The review shows the selected unit, cost, comparison and full selection evidence. A SHA-256 fingerprint binds the reviewed decision, incident, fleet, graph identity and ranking. This is a stale-state check, not a signature or authentication credential. Existing local host/session authentication remains in force.
4. The operator must explicitly confirm and provide reason/context. The workbench checks the review fingerprint under its action lock. The engine re-computes the selection inside the existing serialized override endpoint. A different selection or fleet invalidates the review. The engine revalidates the chosen unit's type and availability before assigning it. Existing audit failure handling releases newly assigned units; uncertain outcomes block subsequent workbench actions.
5. The original decision is retained. The successor contains the chosen ID and route rationale, and the existing `OVERRIDE_APPLIED` audit reason includes graph and selection hashes, legacy and chosen IDs and estimated cost. The operator's original reason remains intact in the override record. The workbench saves the full comparison and checks assignment and rationale consistency.

The core engine has an optional instance-local strategy hook; other engine instances use the legacy behavior. This is not a replacement for the autonomous guardrail allocator. Full multi-type, automatic, equity and emissions-aware allocation are outside this increment. Resource locations can still be synthetic zone centroids and route costs are estimates over a bidirectional graph. No real dispatch or field-response improvement is claimed.

## Reproduce

Install from the exact Milestone 6A checkout with the packaged installer. It checks the original engine Git blob and prior workbench file hashes before writing; it refuses unexpected edits. It makes no commit/push. Stop the old server before installing.

```bash
uv run python -m evidence_workbench serve --mode live --port 8220 --route-aware
```

In a second terminal, use a fresh report filename:

```bash
uv run python -m evidence_workbench audit --port 8220 --output evidence_workbench/proof-output/route-aware-before.json
```

The report's `allocation_comparison` is a read-only same-snapshot counterfactual, not an observed outcome. Review a supported held incident in Operations (e.g. `inc-00010` only if it is still eligible). The UI shows the selected unit, baseline and estimated difference; reopen review if the selection changes. Use the standard approval form or the verification command after reviewing the evidence, but not both on the same incident:

```bash
uv run python -m evidence_workbench verify --port 8220 --approve-incident inc-00010 --operator Ayyan --reason 'Reviewed route-aware simulated fire response' --confirm-simulation --output evidence_workbench/proof-output/route-aware-fire-approval.json
uv run python -m evidence_workbench audit --port 8220 --require-road-motion --output evidence_workbench/proof-output/route-aware-after.json
```

The approval report should confirm selected vs assigned resource, audited rationale, preserved original decision and authorized playback. If the best route has zero road length, use another eligible nonzero-route case rather than forcing a longer route. The CLI proves route data, not actual browser animation. Test playback separately.

## Tests

```bash
uv run python -m pytest -q evidence_workbench/test_allocation.py evidence_workbench/test_audit.py evidence_workbench/test_release.py evidence_workbench/test_dashboard.py evidence_workbench/test_buildings.py evidence_workbench/test_city.py evidence_workbench/test_routing.py evidence_workbench/test_road_network.py evidence_workbench/v4/test_workbench.py evidence_workbench/v4/test_v5.py
uv run pytest -q tests/jevcity
```

Local development tests exercise synthetic graphs and a fixture engine that mirrors the hook contract. Real JevCity regression and live MLX acceptance must be executed on the target checkout. Keep reports and commit source explicitly after validation. Report all unsupported cases and failures, not only successful comparisons.
