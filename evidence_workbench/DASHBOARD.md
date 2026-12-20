# Milestone 4: unified ADIP dashboard

The existing local Workbench and native WebGL city are retained. `/` is now a responsive three-workspace interface; `/city` remains a standalone city page. No additional runtime packages, maps API, or network access are required once the existing OSM files are present. The dashboard embeds the same-origin city, rather than starting another simulation process. Only `/city` can be framed by the same origin; other routes retain `frame-ancestors 'none'`. Host and POST Origin/token protection remain unchanged.

## Run

```sh
uv run python -m evidence_workbench serve --mode live --port 8217
```

Operations: city and response queue, focus selected incident, filter held/assigned incidents, expand scenario, what-if, fleet and route experiments. Approvals use the existing `/preview` and `/approve` methods; they never accept a route proposal as authorization. The embedded city invalidates playback before a mutation and reloads its read-only state after refresh. External tabs do not receive automatic invalidations: refresh before using their playback controls. Movement is visual playback only, not incident state progression or real vehicle travel. The standalone `/city` still works.

Intelligence: five-stage replay of recorded evidence, severity prediction, Laya advisory, policy, and response. Missing fields are explicitly unavailable. The animation is a conceptual replay, not model activation, inference timing, or calibrated certainty. Full raw evidence remains expandable.

Governance: session verification count (not a unit-test count), latest audit activity, full audit ledger, local report summaries and expandable benchmark/stress detail. `/research/summary` reads only allowlisted reports under the configured output directory; missing or invalid reports are explicit. AI proxy agreement is not independent expert accuracy. No production model, allocator, or guardrail promotion.

## Verification

```sh
uv run python -m pytest -q evidence_workbench/test_dashboard.py evidence_workbench/test_buildings.py evidence_workbench/test_city.py evidence_workbench/test_routing.py evidence_workbench/test_road_network.py
uv run pytest -q tests/jevcity
```

Manual acceptance: launch a new server, check all three tabs, select a held incident from the queue, verify proposed route has no playback, review and explicitly approve with a reason, verify the city refreshes and plays the assigned unit, compare latest decision and audit, verify research cards report actual files or unavailable. Use a narrow browser width, check keyboard controls and reduced motion. Test native WebGL with the full local OSM files. Do not commit generated proof-output data, PBF or credentials.

Local verification used unit/API fixtures and a browser DOM fixture with mocked state/approval responses and simulated city bridge messages; direct browser navigation to localhost was blocked in the development environment. This does not establish actual engine approval-to-playback integration or native GPU performance on the full network.
