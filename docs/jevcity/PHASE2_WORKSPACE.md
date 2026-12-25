# Phase 2 workspace implementation

Implemented map placement through the existing incident contract, queue and inspector layout, shared selection, fleet filters, marker clustering, Simulation Director, read-only timeline, and assigned-route previews. The 3D renderer uses central OSM footprints and local streets, procedural infill, proportionate vehicles, incident effects, camera follow, quality settings and on-demand rendering. Dashboard sector summaries, presenter map, counterfactual resource comparisons and governance evidence flow reuse existing records.

## Verification on 2026-12-20

- Production TypeScript/Vite build passed. Existing Three.js bundle-size warning remains.
- Frontend tests passed 62/62. Added dispatch authorization, reset, projection, clock and street-preview tests.
- Backend suite passed 482 tests, four deselected, one warning.
- Lint passed with two pre-existing ref warnings in legacy city3d/WebGLGuard.tsx.
- Browser functional workflow passed 29/29, including override, audit verification, map selection, zoom and clustering. Evidence in /tmp/phase2-demand.
- Additional browser checks verified map coordinates in report requests, no routes for held decisions, preview pause/resume, and reset clearing routes and timeline.
- Presenter map, governance evidence, server audit verification and counterfactual isolation tested. Compared incident, resource, decision and audit snapshots before/after the isolated scenario; unchanged.
- Desktop 1366px and mobile 390px operations screenshots had no horizontal overflow. What-if checked at 820px and 390px.
- Final diff leaves backend, landing, package versions, schema and policy logic untouched.
- Existing remote PR 68 remains open with its previous browser CI failure. Local fixes have not been pushed or committed.

## Limits and remaining work

The backend has no continuous GPS movement, arrival telemetry, historical state reconstruction, or implemented road-closure scenario. Route playback is presentation-only and cannot mark an incident resolved or a unit arrived. Provider-based ETA uses existing OSRM results when supplied; a street sketch has no ETA. The clock advances on simulation events. Live entities with missing coordinates are omitted from maps rather than assigned invented GPS locations.

This is partial geographic coverage. Heights, procedural infill and visual effects are estimates. See dashboard/src/data/GEODATA.md for sources, encoding and licenses. Full terrain, comprehensive building coverage and physical hazard simulation remain unavailable.

The optional OSRM service was not configured during these tests, so a real provider route and its ETA remain unverified. Native LAYA/Vision adapter switching and live feeds were not rerun. Low/Medium/High graphics controls are implemented, but frame-rate benchmarking on integrated graphics and WebGL-loss testing remain outstanding. Initial continuous headless WebGL tests exhausted browser resources; the on-demand renderer completed the full functional workflow. No numerical FPS claim is made.

## Files changed

This is the list of files that Phase 2 changed, kept as it was. A file marked "(removed)" is no longer in the
tree. The pages of the product interface are in [`PRODUCT_UI.md`](PRODUCT_UI.md): Trust & Audit replaced the
Audit Trail and Governance pages, and the What-If page was dropped.

- `dashboard/e2e/functional.mjs`
- `dashboard/src/App.tsx`
- `dashboard/src/components/AuditTrail.tsx` (removed)
- `dashboard/src/components/DecisionFlow.tsx`
- `dashboard/src/components/GovernanceCenter.tsx` (removed)
- `dashboard/src/components/IncidentList.tsx` (removed)
- `dashboard/src/components/MapLayer.tsx` (removed)
- `dashboard/src/components/PeshawarMap.tsx`
- `dashboard/src/components/SimulationControls.tsx`
- `dashboard/src/components/WhatIfSandbox.tsx` (removed)
- `dashboard/src/components/ops/OpsInspector.tsx`
- `dashboard/src/components/ops/OpsMinimap.tsx`
- `dashboard/src/components/ops/OpsScene.tsx` (removed)
- `dashboard/src/components/ops/OpsToolRail.tsx` (removed)
- `dashboard/src/components/ops/OpsView.tsx`
- `dashboard/src/components/ops/opsData.ts`
- `dashboard/src/components/ops/opsRouter.ts`
- `dashboard/src/components/ops/opsStore.ts`
- `dashboard/src/services/api.ts`
- `dashboard/src/components/EventRail.tsx`
- `dashboard/src/components/ops/IncidentEffects.tsx` (removed)
- `dashboard/src/components/ops/UrbanGeometry.tsx` (removed)
- `dashboard/src/components/ops/journeys.test.ts`
- `dashboard/src/components/ops/journeys.ts`
- `dashboard/src/data/peshawarBuildings.json`
- `dashboard/src/data/peshawarLocal.json`
- `dashboard/src/data/streets.ts`
- `dashboard/src/workspace.css`
- `dashboard/src/data/GEODATA.md`
- `docs/jevcity/PHASE2_WORKSPACE.md`
