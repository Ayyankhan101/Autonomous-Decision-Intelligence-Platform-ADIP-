# ADIP 5 / Milestone 8 — Interface and map usability

Presentation-only upgrade for the Milestone 6B/6C dashboard. No engine, backend, routing, audit, data, security middleware or model changes. No additional runtime dependencies.

## Use

Start the usual command from the repository root:

```sh
uv run python -m evidence_workbench serve --mode live --port 8221 --route-aware
```

Open http://127.0.0.1:8221. Choose System, Light or Dark in the header. Theme preferences are stored per browser origin when local storage is available, and the embedded city also receives a same-origin display-only theme message. Standalone `/city` has its own theme selector. Changing the theme does not change the session or authorization.

Operations: search by ID, incident type, zone or decision status; combine with priority and status filters. Use Show route to inspect an incident, Review for the existing human authorization form. Intelligence: distinct stage pictograms and readable policy state, with raw recorded evidence preserved. Governance: contrast and typography adjustments.

Map: incident badges and unit codes (AMB, FIRE, POL, FLD, TMU), readable legend, selected marker details, a keyboard-accessible fleet selector, layer visibility, zoom buttons, near-top-down view, playback speed and progress. Clicking an incident selects it; clicking a resource displays its current snapshot details. At wider zoom or in dense areas, collision avoidance may hide some text labels; the incident and fleet selectors remain available. Hiding a layer only changes visibility. Solid routes remain authorized, dashed routes proposed only, and grey connectors are estimated off-network links. Playback remains a visual simulation and never changes backend state.

## Verification

- Existing 116 workbench regression tests passed in the local fixture checkout; full JevCity/MLX regression requires the installed repository.
- Browser fixture tests used injected API responses and software 3D projection, including both themes, search/priority filters, stage replay, resource marker click, layer controls, camera, playback speed, proposed-route stationary gating and fixture approval/refresh. Direct local browser navigation was blocked in the development environment.
- Verify native WebGL theme colors and performance on the full Peshawar graph on your Mac. Test the browser approval-to-playback workflow with an explicitly reviewed simulation incident. No WCAG conformance claim or GPU benchmark is made.

## Civic / Nova reference adaptation
The supplied JevCity-Civic.html is a standalone illustrative demo, not the live application. This update adopts its navy/turquoise Civic and cyan/yellow Nova identities, map-first layout, selectable recorded decision strip, and Nova left-hand map inspector. Nova intentionally retains the reference's dark indigo map. Typography uses system sans-serif and monospace instead of redistributing its embedded font. The original mock graph, scripted predictions and demo authorization logic are not included. The OSM renderer, source data, API contracts, simulation-only wording, and approval controls are retained. Theme names map to the existing light/dark preference, so preferences remain compatible.

## Civic presentation polish
The current selection strip reflects only the latest recorded incident/decision and provides a link to Intelligence and the existing operator review. Changing the selection cancels an outstanding review and ignores late preview responses. The presentation toggle hides the queue and scenario tools, not an open review or the research disclaimer; exit using the button or Escape. The city Fit route and Locate selected unit controls change the camera only, never allocation or simulated lifecycle.
