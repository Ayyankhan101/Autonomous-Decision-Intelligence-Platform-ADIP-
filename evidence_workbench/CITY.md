# ADIP 5 — City twin (Milestone 3B)

Install on the routing milestone (`c643b45`). Run the existing workbench with
`uv run python -m evidence_workbench serve --mode live --port 8215` (or `mock`).
Open `/city` or use the Operations header link. No new Python or npm dependencies.
The cached `proof-output/peshawar-road-network.json` is required; do not re-download
it or commit it. The server uses exactly the same graph and projection as routing.

- The city displays the existing OSM network and current synthetic incident/fleet
  snapshot. A selected incident shows the best unassigned candidate as a dashed
  proposal, or a solid route for an existing matching assignment.
- Use the existing Operations review form for any assignment. Return to the city,
  select the same incident, then refresh if needed. The planner cannot authorize or
  change an assignment. An available unit never animates along a proposal.
- Playback checks the latest decision, assigned resource status and incident
  resource IDs, lifecycle and validation status, and blocked/audit-write flags.
  This is snapshot consistency, not an independent audit-chain certification.
- Vehicles move along the backend's road vertices; estimated connectors are dashed
  and not played as roads. Playback ends at the snapped road endpoint. Time is
  accelerated (roughly one simulated road minute per playback second, clamped to
  2–45 seconds); distance-based interpolation is not real-time GPS or travel time.
- Orbit, zoom, reset, pause and restart are local display controls. A fresh snapshot
  resets playback. No autonomous progression or simulated lifecycle changes are
  introduced. One selected incident's routes are animated at a time; the remaining
  units are static markers at their recorded or synthetic zone locations.
- Native WebGL uses a local shader and buffered geometry. If no WebGL context is
  available, the page labels its Canvas 2D projected-3D fallback. The road layer
  uses full graph geometry, with no buildings or terrain invented.
- OpenStreetMap © contributors, ODbL: https://www.openstreetmap.org/copyright.
  Roads are a bidirectional research graph; no verified speeds, turn restrictions,
  legal navigation or actual dispatch. No external map tile or JS CDN requests.

## Tests

`uv run python -m pytest -q evidence_workbench/test_city.py evidence_workbench/test_routing.py evidence_workbench/test_road_network.py`

Local fixture checks cover proposals, matching assignments, mismatches, blocked
snapshots, disconnects, geometry provenance, local host guard and no mutation.
Browser smoke used actual fixture API response data in a Chromium page, with a
software projection because native WebGL was unavailable in the test environment.
Mac native WebGL, actual full-size OSM rendering performance, and real workbench
approval-to-playback still require integration verification.

Manual verification: select a held incident, verify Play is disabled. Approve via
Operations (with explicit operator confirmation); return to /city and select the
same incident, verify the assigned ID and decision ID match. Play, pause, restart,
and confirm backend evidence has not changed during playback. Repeat with another
incident, congestion and camera controls. Preserve original research reports.
