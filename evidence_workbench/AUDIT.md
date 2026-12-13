# ADIP 5 — final engineering audit, increment A

This incremental hardening update targets the verified Milestone 5 workbench, not the legacy public JevCity API. It does not change the inference model, core allocation algorithm, original replay, station data, or road/building data. It must not be used for real emergency dispatch.

## Confirmed findings and disposition

| Finding | Disposition |
|---|---|
| Approval checked `blocked` before acquiring the serialization lock. A queued approval could pass a failed concurrent action. | Readiness is checked inside the same lock as injection and sandbox operations; concurrent tests cover the race and duplicate approval. |
| An evidence-export failure or uncertain mutation result could leave the session usable despite incomplete verification. | Fail closed; preserve the previous file on failed replace, latch `blocked` until successful post-action checks, never claim engine rollback. Audit is still in memory; this is not durable transaction recovery. |
| A partially inconsistent incident/decision/fleet link could animate the intersection. | Require complete matching assignment sets and no other incident claim for the selected unit. Reject stale assignment links at approval eligibility. |
| One-vertex route counted as a successful assignment and route-data check. | Separate nonzero road route evidence from authorization, count vertices and road kilometers, optional `--require-road-motion` acceptance gate. Browser motion remains separately unverified. |
| Default mock-feed fleet has no station coordinates; route point() falls back to zone centroid. Original replay also uses zone centroids. | Explicitly count centroid-backed candidates and suggest a held case with an expected nonzero road route; do not change already published research inputs or invent station locations. |
| Existing operator override picks first available ID per recommended type, not the routing optimizer's best candidate. | Report both choices. No silent change to allocation policy; optimizer remains advisory. Promotion requires design, tests and separate evidence. |

## Install and test

Run installer in repository root, stop the old server, use a new port. Startup creates a new isolated session; earlier exported evidence is retained.

```
uv run python -m evidence_workbench serve --mode live --port 8219
```

In another terminal:

```
uv run python -m evidence_workbench audit --port 8219 --output evidence_workbench/proof-output/audit-before.json
```

The audit uses GET requests only, compares each incident's route and city results, checks inventory links, checks the snapshot remained unchanged and records request round-trip durations. `suggested_motion_test` is conditional on unchanged state. It considers only an eligible non-low-priority held incident with one recommended resource type matching the planner's primary type and a nonzero road route from the current override's first available ID. If null, inspect the report and use a different simulated scenario; do not force an approval.

Review the suggested incident in Operations and explicitly confirm the simulation assignment yourself. Then:

```
uv run python -m evidence_workbench audit --port 8219 --require-road-motion --output evidence_workbench/proof-output/audit-after.json
```

Open /city on port 8219 and select the approved incident, refresh, play, observe travel, pause and restart. A nonzero route proves route data, not screen motion or actual GPS. Report files are create-only; use new filenames on repeat. Do not commit proof-output or cached PBFs.

## Remaining work

Real-engine concurrency and failure injection, complete browser validation, broader repository review, full-size performance/memory profiling, reproducible dataset/model evidence and independent expert ground truth remain outstanding. One-way roads, turn restrictions, realistic fleet location and optimizer-driven actual assignments are not implemented by this increment. Round-trip timings are not a benchmark of real response time. Test fixture success is not proof of real emergency safety.
