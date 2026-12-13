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

## Guided decision replay

Intelligence contains a five-stage recorded-decision replay with step navigation, play/pause, a stage network, real advisory distribution (if present), policy reasons and recorded resource assignments. It is explicitly an explanatory visualization, not model activations or inference timing. It stops when changing workspace, changing incident, refreshing state or hiding the tab. Map and governance links only navigate; they never approve or start vehicle playback. No backend files or research evidence are modified.

## Civic/Nova cinematic camera and experiment explorer
Smooth camera transitions are optional and disabled by reduced-motion preferences or software rendering. Follow tracks the selected authorized unit when available, otherwise the first authorized route. Camera movement does not start playback, mutate the engine, or authorize a proposal. The Governance experiment explorer reads the four explicitly named performance reports via the existing read-only summary endpoint. Missing reports and unavailable values are not filled with simulated values. Reported statuses, sample seeds, workload sizes and timing units are shown; software latency is not field ETA.

## Response visualization
- Original cached procedural vehicle meshes distinguish all five fleet types; automatic detailed geometry at closer zoom or simple mode at any zoom. Wheels, windows, roof markings and type-specific equipment are illustrative and not to scale.
- Response effects can be switched off, and dynamically respect reduced-motion settings. Slow lighting only applies during actual authorized visual playback; pauses and completions stop it. Selected incidents have a gentle ring; it is not a model of fire spread or damage.
- Static arrowheads show the direction of authorized routes only. Proposed routes remain dashed and stationary. Arrival labels explicitly refer to visual playback, not a backend lifecycle update. No mutation, real GPS, or dispatch is introduced.
- Inspect unit zooms the camera to the selected resource (or its current visual playback position) without changing selection or authorizing anything. Vehicle geometry is deliberately exaggerated for visibility.

### Guided demonstration and incident history
Open **Demo guide** in the header. Select an incident and advance through Observe, Evidence, Models, Policy, Response, Audit and Research. The guide changes the displayed workspace only; it never approves an incident, starts playback, injects an event or changes the simulation. Use the existing explicit review and playback controls separately. Governance's incident timeline shows decisions and audit entries linked by incident ID or decision ID from the current snapshot; selecting old records does not change the live decision. Missing timestamps and values are shown as unavailable. Existing camera, theme and research controls are preserved.

## Civic/Nova finishing pass
Directional roof/wall shading is baked from footprint orientation; no physically simulated cast shadows. Responsive wrapping, keyboard skip links, stronger selected map labels and recorded evidence provenance. Existing visual controls and mutation contracts unchanged.
