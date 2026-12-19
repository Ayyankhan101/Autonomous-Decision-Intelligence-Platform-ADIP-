# ADIP dispatch workspace

## Operator workflow

Open `/dashboard` on the JevCity server. Dispatch is the default. Existing `/dashboard?mode=operations` links still work. Select **JevCity → Presenter** for the read-only Decision Flow walkthrough, or share `/dashboard?mode=presenter`. Choose **Operations** to return. Reload and browser history retain the mode. The first screen combines the incident queue, Peshawar map and the selected incident's response record. The JevCity menu opens the other workspaces. The settings button opens the mode, refresh and simulation controls. The question mark opens the guided walkthrough.

- **Dispatch** shows open incidents. Search by incident, zone or unit, filter by assignment or human review, and sort by report order. Selecting a marker or queue item updates the same record. The bars show recorded response stages, never elapsed travel time.
- **Incidents** includes resolved reports. Open a row's details to inspect validation, decision state, source counts and assignments. An open incident can be located on the map.
- **Fleet** lists resources and their actual status in the current session. An assigned unit links back to its incident.
- **Performance** groups the current open incidents by zone or type. Stacked bars separate assigned incidents from those without units. Values represent a snapshot, not historical trends.

Use **Inspect response** for the decision trace and evidence. The controls button beside search leads to the simulation panel, incident reporting and policy configuration. Reporting and overrides continue to use the server's validation and audit paths.

## Map and data boundaries

Dispatch opens an interactive 3D map of Peshawar. Drag to orbit, right-drag to pan, and scroll or use the zoom buttons to zoom. Select an open incident in the queue or on the map to inspect it. Selecting an assigned unit opens its active incident. The 3D view has independent controls and filters from City Operations.

Choose **2D map** for the street basemap, zone overlays and provider route geometry. Use `/dashboard?map=2d` on low-power devices. Switch back with **3D map**. If WebGL 2 is unavailable or the browser loses its graphics context, Dispatch switches to 2D and retains the incident selection.

Buildings and vehicle graphics are illustrative. Only mock sessions animate local assignment travel. The 3D animation is independent of the provider route, and may use a direct segment where the street graph is disconnected. Reported positions can fall back to approximate zone locations. Neither view provides vehicle tracking. Provider estimates remain available under **Road routes** in either view.

The browser reads one dashboard snapshot from `GET /api/dashboard` and checks global context through `GET /api/feeds`. Global feed health does not establish an incident's origin. A live feed does not establish live dispatch or vehicle GPS.

Road previews use the existing incident route endpoint. An estimated time or distance requires a successful provider response. When no route is available, only mock sessions may illustrate an assignment with the local street graph. The map labels these paths explicitly. Never treat an illustration as driving directions. See the [road data attribution](../tools/README.md).

## Local verification

Run from the repository root with Python 3.13, uv, Node and pnpm 10. Use a disposable port and an in-memory audit store. The browser tests reset the simulation and submit test records.

```sh
uv sync --locked --python 3.13
(cd dashboard && pnpm install --frozen-lockfile && pnpm run lint && pnpm test && pnpm build)
uv run --locked --python 3.13 pytest -q tests/jevcity/test_dashboard_phase5.py tests/jevcity/test_api.py
JEVCITY_FEED_MODE=mock JEVCITY_AUDIT_PATH=:memory: JEVCITY_RATE_LIMIT=0 uv run --locked --python 3.13 uvicorn jevcity.api.app:app --host 127.0.0.1 --port 18531
```

In another terminal, use the same disposable server.

```sh
cd dashboard/e2e
npm ci
npx playwright install chromium
export BASE=http://127.0.0.1:18531
npm run test:dispatch
npm run test:report
npm test
```

For an approved self-hosted routing service, configure `JEVCITY_OSRM_URL` before starting the server and run `npm run test:route` separately. A mock browser pass does not verify external providers or model quality.
