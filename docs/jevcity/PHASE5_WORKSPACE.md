# Phase 5 workspace

The Operations overview leads with the Peshawar map. City Operations keeps the map, incident queue, fleet and selected response together. Switch the side panel from Incidents to Fleet to filter the real resource pool. Locate or follow a vehicle in the existing 3D view. The Simulation Director and contextual feeds open above the map. Existing scenario and audit workflows remain available from the navigation.

Presenter opens over the central neighborhood. The headline follows the selected incident's recorded decision and execution state. The scenario panel holds the controls and vehicle progress. Open advanced details for model estimates, LAYA advice, policy reasons and the decision record. The recent timeline and fullscreen share the same simulation session. Use manual camera controls or disable Auto camera if you want to frame a shot yourself.

City lighting offers Daylight, Blue hour and Intelligence. Low, Medium and High graphics settings remain available. Illustrative traffic is opt-in, uses a small instanced batch and follows fixed segments in the extracted road network. It stops with paused simulation or reduced motion. Buildings, roof additions, lighting, vegetation and traffic are presentation geometry. Existing reports, fleet trajectories and incident phases still come from the original API. Lighting themes are independent of simulated time and weather.

## Sources

The renderer reuses the bundled Peshawar OpenStreetMap extracts covered by ODbL 1.0 and the existing Manrope typography and Lucide icon set. The building infill, roof details, facade texture, ambient cars and environmental effects are procedural. Phase 5 adds no external assets or runtime dependencies. [Full geographic provenance](../../dashboard/src/data/GEODATA.md)

## Source changes

- Operations and Fleet under `dashboard/src/App.tsx`, `components/MapLayer.tsx`, `components/WorkspaceFleet.tsx` and `workspace-premium.css`.
- Presenter and scenario views under `dashboard/src/components/GuidedCity.tsx` and `WhatIfSandbox.tsx`.
- Renderer under `dashboard/src/components/ops/{OpsScene,OpsView,UrbanGeometry,AmbientTraffic,IncidentEffects}.tsx` and `{opsTheme,urbanPlan}.ts`.
- The guided browser test opens the evidence disclosure and targets the new headline placement. The authoritative execution test still exercises the Phase 4 contract.

The production build's lazy City Ops chunk measured 156.7 kB minified and 51.5 kB gzip. The previous chunk was 153.6 kB minified. Chromium screenshots were captured with software WebGL and do not establish integrated-GPU frame rates. The 3D environment uses an orbital camera and procedural neighborhood infill. Exact buildings, street-level navigation, and physical fire or flood behavior are outside this implementation.

## Verification

The production build and TypeScript check succeeded. Vitest passed 69 tests. Oxlint reported the two existing WebGLGuard ref warnings. The default Python regression suite passed 791 tests with one skip and seven model tests deselected. The Chromium execution scenario covered incident reporting, a shared paused 2D/3D position, reconnection, speed changes, arrival, response, resolution, return, release and reset during an accident response. Guided review and isolation, report recovery and the 390-pixel Presenter viewport were also checked in Chromium. Native inference and external OSRM were outside these local checks.

The Operations browser run passed all 29 checks, including a human override, server audit verification and the what-if result. It reported no console errors, throttling or server errors. The override test now scopes acknowledgement checks to the open dialog so unrelated workspace toggles are excluded. The mobile drawer, fleet filter and Presenter fullscreen were also exercised directly.
