# ADIP v5 — Milestone 6C performance and contention experiments

This additive benchmark runner uses the installed Milestone 6B engine, routing and
workbench. It does not connect to a running dashboard, modify the original
recording or change allocation policy. Each engine trial starts its own
in-memory audit, with mock external feeds and no TCP listener. The contention
runner performs explicitly simulated approvals in temporary workbench output
folders. Only the requested, new JSON report persists. Existing output paths
are refused. Do not use this research tool for real dispatch.

## Run from the repository root

```sh
uv run python -m evidence_workbench performance --suite scale --mode mock --counts 50,100,250,500 --output evidence_workbench/proof-output/perf-scale-mock.json
uv run python -m evidence_workbench performance --suite routing --seeds 42,73,123 --route-queries 20 --output evidence_workbench/proof-output/perf-routing.json
uv run python -m evidence_workbench performance --suite contention --mode live --workers 2,5,10,20 --seeds 42,73,123 --output evidence_workbench/proof-output/perf-contention-live.json
```

Live model scalability, separately from mock scalability (Apple Silicon):

```sh
uv run python -m evidence_workbench performance --suite scale --mode live --counts 50,100 --output evidence_workbench/proof-output/perf-scale-live.json
```

For a small preliminary test, use `--counts 10` or `--workers 2` and a new
output name. Stop other compute-intensive experiments if measuring latency.

## Experiment design

* Scale: one fresh engine session per workload, same seed for prefix-comparable
  50/100/250/500 inputs, 10% deliberately invalid reports. Sequential private
  ASGI API requests, real validation/policy/engine; `--mode mock` is not live
  inference. Timed actions exclude subsequent decision lookup; wall throughput
  includes those lookups. The dashboard's 200-incident UI limit is not exercised.
  Check invalid report isolation, decision identity, audit, inventory and sandbox.
* Routing: sample ordered distinct zone-centroid pairs using three seeds. For
  each pair, compare normal cost, 2x congestion assumption and closure of the
  first normal-path way. The closure must not use that way; disconnecting a route
  is legitimate. Check cost monotonicity and report per-query statuses. Graph
  load latency and peak process RSS are recorded. Repeated zone pairs are not
  independent observations. Routing is not actual traffic or navigation.
* Contention: one fresh replay and eight additional synthetic fire reports per
  worker count; seeds cycle across runs. In each, use the real engine via private
  ASGI API and production Workbench service. Threads start at a barrier before
  the service lock; duplicate reviewed requests require one committed successor
  and all other requests rejected. A second race uses distinct naturally held
  incidents of the same type, up to the worker count; the full-fleet review
  fingerprint intentionally invalidates stale previews after the first commit.
  Then try fresh reviews to exhaust the fire fleet and check rejection without
  mutation when another held case remains. No forced holds or policy bypass.
  Each race includes service lock wait, routing, audit and temporary export time;
  this is not public HTTP load testing. Actual request count is recorded. Cases
  without a natural precondition are incomplete, not silently passed.
* Allocation: same-snapshot legacy ID vs route-aware minimum cost comparisons
  at the beginning of each contention trial. These are counterfactual costs,
  not actual paired legacy executions and not independent field outcomes.

## Interpretation

`status=passed` means all implemented invariants passed; `failed` means an
invariant failed or the run raised an exception; `incomplete` means a natural
contention precondition was unavailable. Exit codes 0, 1, 2 respectively. Inspect
individual runs and the actual denominators. A live-model failure is reported,
not counted as success. Reports include source SHA-256s for selected code files,
Git status, graph and replay identities when relevant. They do not capture every
model artifact or dependency hash. Percentiles are nearest-rank, small-sample
P95/P99 are descriptive only. Peak RSS is process cumulative high-water memory,
not a per-test allocation measurement, GPU memory or browser memory. No browser
FPS, external HTTP throughput, multi-process concurrency, or real dispatch
validation is claimed. No fault injection is performed by this runner; earlier
unit tests still cover simulated audit-write faults.

## Tests

```sh
uv run python -m pytest -q evidence_workbench/test_performance.py
```

Unit tests use synthetic graphs and fixture engines, not live throughput evidence.
Full benchmarks must be executed on the target repository/device. If a workload
fails, preserve its JSON report and inspect the error/invariant before changing
any policy or test gate.
