# JevCity educational execution

## Run a demonstration

From the repository root with the existing Python and dashboard dependencies installed, build the frontend, then start one API worker. This example uses a new, disposable in-memory audit. Do not point the browser tests at a shared instance.

```bash
(cd dashboard && npm run build)
JEVCITY_FEED_MODE=mock JEVCITY_AUDIT_PATH=:memory: .venv/bin/uvicorn jevcity.api.app:app --no-proxy-headers --host 127.0.0.1 --port 8200
```

1. Visit [Presenter](http://127.0.0.1:8200/dashboard?mode=presenter). Click **A: Verified emergency**. This starts a new session and enables execution for **all eligible assignments in the session**. The scenario submits a severe fire at a fixed simulated point in the north zone (34.0325, 71.5679). The normal model, LAYA adapter and policy determine the result. Read the runtime label. Mock LAYA does not demonstrate native inference.
2. If approved, watch the unit follow the route, switch to **2D**, pause and resume, or change the speed. **B: Reports disagree** shows a hold: no unit moves, and a person signs the decision in the panel.
3. The unit remains occupied through the return leg. Resolution applies to the incident. Release applies to a specific vehicle. Use the simulation timeline in **Decision History** for recorded transitions and **Trust & Audit** for decision evidence and the separate server verification action.
4. On the other pages, press **Simulation Paused · Start** in the header. It starts the clock and simulated travel together. **Start Simulation** and **Resume Simulation** in Settings do the same. Reset clears execution and turns continuous ticking off. A fresh start also replaces the session.

## Implementation and boundaries

- `jevcity/simulation/execution.py` owns in-memory stations, journeys and a chronological window of the last 1,000 execution transitions. Each event includes session-relative sequence, simulated timestamp, incident, resource, decision, previous and new phase, and position. Execution events are separate from the existing decision hash chain. They expire on reset or process restart. The execution session number is local to the worker.
- `jevcity/api/app.py` creates the layer per app and serializes advancement and operator mutations using the engine lock. A lifespan thread wakes every quarter second, carrying fractional credit into integer one-second ticks on the existing clock. Allowed rates are 1, 2, 4, 8 and 16. The original event increments still apply. Lock contention or slow hardware can reduce wall-time pacing. The same inputs at the same simulated ticks and initial state yield the same exercise. A reset deliberately retains existing audit history and the decision counter.
- The engine only follows current assignments corroborated by the pool, incident and latest committed decision. Rejection, review, escalation and dismissal cannot dispatch. Existing approved degraded-policy allocations remain eligible. A priority edit alone cannot lift an escalation. Invalidated journeys stop. The execution layer does not rewrite policy or allocate other units. Unroutable assignments remain reserved and require operator attention. Reset is the recovery option for unresolved exercises.
- Arrival at a simulated access point changes the unit to busy. Response starts the next tick. Every assigned unit must complete service before the incident resolves. The return journey follows the reversed geometry. Only reaching the station releases the unit. Default service durations are fire 45 s, accident 30 s, flood 60 s and traffic 25 s. Default speed is 12 approximate map metres per simulated second on a free road, 60% of that in slow traffic and 30% in heavy traffic (see "Simulated traffic" below). Configure the Python app factory with e.g. `create_app(response_seconds={"fire": 60}, travel_speed_mps=10)`. These constants are educational assumptions, without scientific or operational validation.
- Existing what-if runs are decision-only. They never start an execution worker, access a mutable journey or dispatch resources. The sandbox restores the shared simulation clock before releasing the lock. The layer does not implement replay of a historic world state.

## API

`POST /api/simulation/execution` with JSON `{"speed":4}` enables the layer or updates its rate. A paused clock stays paused. It returns the execution snapshot. Live feed or station fleets return 409. A missing graph or unsupported speed returns 422. There is no client endpoint for arrival, location injection, authorization or success.

`GET /api/dashboard?include_execution=true` adds an atomic `execution` snapshot with `session`, `enabled`, `speed`, `updated_at`, `speed_mps`, `response_seconds`, `units` and `events`. The original query returns the original payload. Position arrays are [latitude, longitude]. Units carry category, station, phase, incident and decision references, route, destination, heading in degrees clockwise from north, leg progress (0–1), approximate remaining metres, simulated ETA seconds, the `traffic` level of each part of the route, `duration_s` for the whole way, and `alternatives`: the ways that were not taken, until the unit arrives. An unavailable measurement is null. Release retains the last journey references for explanation. Current availability and assignment come from the original pool.

The dashboard still uses one 1.5 s poll with no overlapping fetches. Both maps consume that sample. The 3D view may blend along the received polyline for up to 1.4 seconds, with no extrapolation. On disconnect it freezes and identifies the last received snapshot. A reconnect consumes the latest snapshot rather than applying missed events twice.

## Data and limitations

`jevcity/simulation/roads.py` reads the existing major and local OSM extracts under `dashboard/src/data`. Keep those files with the Python source when deploying. See [extract provenance](../../dashboard/src/data/GEODATA.md). © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). No paid service, new imagery, GPS or external routing credentials are used. The previous optional OSRM preview remains separate.

The graph uses shared projected nodes, ignores components under ten nodes and treats every road as two-way. With simulated traffic all ways are found with A*. A run without traffic uses Dijkstra. The dataset is incomplete, especially outside the center. No one-way restrictions, road closures, turn penalties, real traffic or building access are modeled. The projected scale is approximate. Synthetic station lots near zone centers may snap up to 650 map metres to the network. A destination must be on the same component within 350 map metres of the report. Incidents remain at the report location. No straight line fills a gap. Reaching the access node is an exercise event only.

### Simulated traffic

`jevcity/simulation/congestion.py` makes up the traffic. No traffic data, real or predicted, is used, and it has no link with the traffic model of the platform or with the illustrative cars of the 3D view. The city is divided into squares of 350 m. The session seed decides for each square whether its main roads are free (50%), slow (28%) or heavy (22%), so the same seed gives the same traffic. Side streets are free. Every road within 200 m of an open and approved `traffic_spike` case is heavy. A report that waits for a person or was turned down changes nothing.

When a unit is sent, `Roads.options` looks for up to three ways: the fastest with this traffic, the shortest, and ways over other roads. A way is left out when it shares more than 70% with a way that was found before it (measured on the shorter of the two), or when it takes more than 1.7 times as long as the fastest (the shortest way may take longer, because it shows what the unit avoids). The unit takes the fastest one. The others are shown for comparison: nobody can send the unit over them. The traffic of a trip is that of the moment the unit is sent. It is read again when the unit starts its way back, over the same roads. The choice of the unit itself does not use this traffic.

In the 3D city a click on a vehicle that is on a trip locks the camera on it and shows its whole route and the other ways. The way taken is blue, other ways are grey, slow parts are orange and heavy parts are red. The lock ends with "Unlock", when a person moves the view, or when the trip is over.

## Checks

The default Python suite and focused checks use the existing test environment with development dependencies. For the browser suite use the separate Playwright installation in `dashboard/e2e`. Run sequentially against a throwaway mock server. These tests reset the session and some create overrides.

```bash
.venv/bin/python -m pytest -q
(cd dashboard && npm test && npm run lint && npm run build)
cd dashboard/e2e
export BASE=http://127.0.0.1:8200 THROWAWAY_MOCK_BASE=http://127.0.0.1:8200
node execution.mjs
node guided.mjs
node report.mjs
node functional.mjs
node soak.mjs
```

One local smoke measurement on a seeded central fire with a 17-unit mock pool took 259 ms for cold graph initialization and station placement, 14 ms for first route reconciliation and 0.019 ms median / 0.056 ms p95 per tick across 140 ticks. The execution portion alone was about 6.6 kB early in travel. This measures Python execution, excludes decision inference, and is not a frame-rate or concurrency benchmark. Longer event histories increase snapshot size.

### Phase 4 verification snapshot

- Full default Python run in the separate test checkout with the Phase 4 backend and geometry inputs copied in. 791 passed, 1 skipped, 7 deselected by the default model marker. Native Apple Silicon evaluation and the scientific gates were not rerun.
- Production build (including TypeScript) succeeded. 69 frontend tests passed. Oxlint reports the two existing WebGLGuard ref warnings. The Three.js bundle still triggers the Vite size advisory.
- The Chromium execution test verified a paused fire in 2D and 3D, a disconnected client rejoining the session, speed changes, the recorded lifecycle through return and release, unchanged audit and decision records, and reset during an accident response. Guided fallback, report recovery, feed context fixtures, Civic Nova and all 29 functional checks passed. The 335-second default-rate test saw 234 successful responses, zero 429s and zero unreachable samples. External OSRM was not configured.
- The dedicated reporting test resets its disposable session to prevent an earlier paused exercise from rejecting the injection. The soak targets the dashboard rather than the public landing route and requires successful API responses.

### Phase 4 file scope

- Backend and tests — `jevcity/api/app.py`, `jevcity/simulation/{execution,roads}.py`, `tests/jevcity/test_execution.py`, and the additive route registration in `tests/jevcity/test_audit_phase4.py`.
- Dashboard source under `dashboard/src` — `App.tsx`, `types/api.ts`, `services/api.ts`, `hooks/useDashboardData.ts`, `components/{GuidedCity,EventRail,ExecutionStatus,PeshawarMap}.tsx`, `components/guided.css`, `components/ops/{OpsScene,OpsInspector,OpsView}.tsx`, `components/ops/{journeys,executionText,execution.test}.ts`. `GuidedCity.tsx`, `guided.css` and `ops/OpsScene.tsx` are no longer in the tree: the Presenter and the 3D city of [`PRODUCT_UI.md`](PRODUCT_UI.md) replaced them.
- Browser checks — `dashboard/e2e/{execution,guided,report,soak}.mjs`. Earlier workspace changes are still present in the working tree.
