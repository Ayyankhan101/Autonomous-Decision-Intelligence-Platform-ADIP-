# Guided presentation

> **Replaced on 2026-12-25.** This page describes the first Presenter. The current one is described in
> [PRODUCT_UI.md](PRODUCT_UI.md#the-presenter). The commands at the end still work.

Open `/dashboard?mode=presenter`. Use a disposable mock session for a classroom demo. Start Demonstration resumes a paused session and **adds actual simulation reports** for response, competition and conflicting reports. It does not reset the city. Competition submits two requests, so the first can succeed if the second fails. Inspect the timeline before retrying. The scarcity scenario alone calls the isolated what-if endpoint.

## Reading the scene

- The primary clock advances on simulated events (`simulation/state.py`), not wall time. Refreshing the same dashboard snapshot will not advance it. The injection response and subsequent dashboard refresh expose decisions, not independently timed model and policy progress events.
- The model estimates severity, LAYA can propose an action, and the decision record carries the governed result. Human overrides remain accessible through Operations. An audit match in the loaded window is not hash-chain verification. Use Trust & Audit for that.
- Reports can include coordinates. A mock position without coordinates is estimated inside its zone. The static stations used by live feeds are not vehicle telemetry. The footprint extract covers only part of Peshawar. See [geodata notes](../../dashboard/src/data/GEODATA.md). Roof highlights and road obstructions use nearby geometry as illustrations, not observations about a specific property or road.
- A journey needs corroboration from the current incident, latest non-sandbox decision and assigned or busy resource. A review hold cannot authorize a trip. The optional routing provider can supply geometry and duration, not observed positions. In mock mode with no configured provider, a street sketch connects nearby points only if the local road graph supports it. This does not account for road legality, closures or traffic. When no path exists, use the response summary.
- The 12-second preview is client-only. Progress measures the illustration, not arrival. Pausing the session suspends it. Neither the renderer nor its timeline writes movement, arrival or resolution events.
- The sandbox reevaluates the latest eligible report with mock LAYA and an isolated copy of the resource pool. The removal case drops the first ambulance by identifier if present. Decision candidate IDs are scoped to an individual decision. The API does not return a second fleet inventory, so a missing candidate is not a fleet count. Differences describe the two records without attributing causes.

## Reproduce the browser check

Build the dashboard first. From the repository root, start an isolated server with the project virtual environment active.

```sh
JEVCITY_FEED_MODE=mock JEVCITY_AUDIT_PATH=:memory: uvicorn jevcity.api.app:app --no-proxy-headers --host 127.0.0.1 --port 8493
```

In a separate terminal with the existing Playwright installation, run the following. **Both tests reset simulation state.** Never target a shared server.

```sh
cd dashboard/e2e
THROWAWAY_MOCK_BASE=http://127.0.0.1:8493 node guided.mjs
BASE=http://127.0.0.1:8493 node functional.mjs
```
