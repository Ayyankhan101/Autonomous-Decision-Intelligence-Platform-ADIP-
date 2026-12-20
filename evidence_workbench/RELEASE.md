# ADIP v5 — Consolidated research application

## Architecture

The entry point is `python -m evidence_workbench`. The unified dashboard stays in
`v4/` for import compatibility. `config.py` owns canonical local paths and safe
simulation settings; `v4/app.py` hosts the single loopback listener and the
existing `Workbench` service. `transport.py` owns a private ASGI application
lifespan and HTTPX client via an AnyIO blocking portal. It replaces the production
use of `fastapi.testclient.TestClient` without bypassing JevCity API validation,
serialization, middleware, bearer authorization, or policy. There is no second
TCP listener. The simulation engine, audit, Laya, routing and city modules retain
their existing contracts. The existing test suite can still use TestClient.
The legacy triage server and original React dashboard are retained; removing them
requires a separate dependency/migration review. Historical research scripts are
not deleted. No new dependencies beyond already installed runtime libraries.

## Reproducible launch

```sh
uv run python -m evidence_workbench --help
uv run python -m evidence_workbench doctor --mode live --port 8218 --output evidence_workbench/proof-output/release-doctor.json
uv run python -m evidence_workbench serve --mode live --port 8218
```

`doctor` checks package versions, Apple Silicon/MLX availability when requested,
validated topology and building geometry, replay hash, known report hashes,
revision/dirty status and whether the requested port is free. It does not load the
model or claim field accuracy. Run it before starting the server. It reports
missing research reports without treating them as required runtime dependencies.
Keep the OSM attribution and cached PBF; the road extract may omit source timestamp.

## Read-only acceptance

In a second terminal, run:

```sh
uv run python -m evidence_workbench verify --port 8218 --output evidence_workbench/proof-output/release-readonly.json
```

This checks initial evidence, graph identity and coverage, healthy city state,
building availability, report endpoint, proposed/held route behavior (when an
eligible held incident exists), and that the dashboard snapshot is unchanged.
It lists eligible held incidents. It does not approve anything, modify policy or
claim browser acceptance. The absence of eligible held incidents means no held
route was exercised. Use a fresh live simulation or inject a scenario through the
existing UI if you need one. Do not treat a missing playback test as a pass.

## Explicit simulated approval acceptance

Review a held incident in the Operations UI without confirming it. Read the
eligible list and select the exact ID. Use your actual operator name and reason.
In an isolated demonstration session only:

```sh
uv run python -m evidence_workbench verify --port 8218 \
  --approve-incident YOUR_INCIDENT_ID --operator YOUR_NAME \
  --reason 'Reviewed the evidence and authorize this simulation only' \
  --confirm-simulation --output evidence_workbench/proof-output/release-approval.json
```

This command **changes simulated state** through the existing approval endpoint.
It requires explicit selection and confirmation; it checks the high-risk preview,
first verifies that an unconfirmed request is rejected without mutation, then
submits one confirmed request, checks the service's audit/immutability assertions,
and compares the actual assigned unit paths against the city playback response.
It never retries approval automatically or forces a unit assignment. If a request
fails or is interrupted, inspect the dashboard before attempting another approval.
A JSON report alone does not demonstrate animation in a real browser. Select the
incident in the embedded city and use Play authorized to verify native rendering.

## Regression and limitations

```sh
uv run python -m pytest -q evidence_workbench/test_release.py evidence_workbench/test_dashboard.py evidence_workbench/test_buildings.py evidence_workbench/test_city.py evidence_workbench/test_routing.py evidence_workbench/test_road_network.py evidence_workbench/v4/test_workbench.py evidence_workbench/v4/test_v5.py
uv run pytest -q tests/jevcity
```

Local fixture tests do not replace target-machine live inference, full dataset
and browser tests. Route costs and vehicle playback are simulated. Most building
heights are estimated. AI proxy labels are not independent human ground truth.
No production model or routing policy was promoted. Do not publish raw PBF or
large proof outputs with source changes; preserve research reports separately.
