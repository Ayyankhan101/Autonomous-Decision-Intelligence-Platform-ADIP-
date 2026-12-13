# Milestone 3C — City visual refinement

This is an incremental upgrade of the Milestone 3B renderer, not a replacement of the decision engine. No new Python or JavaScript packages are required. The city continues to use the same validated OSM road graph, coordinates, route paths, incident records, resource states and assignment authorization checks. The renderer uses native WebGL with a software projection fallback. No Three.js or GLTF assets are bundled.

## Install and launch

From the ADIP repository root, run the provided installer. It requires the exact Milestone 3B baseline (or already-installed identical files), and refuses to overwrite other local edits.

```
uv run python -m evidence_workbench.buildings --extract
uv run python -m evidence_workbench.buildings --inspect
uv run python -m evidence_workbench serve --mode live --port 8216
```

The extractor uses the existing `~/Downloads/adip-osm-cache/pakistan-latest.osm.pbf` and `osmium` on PATH; it does not contact any network server. Optional `--pbf` selects another local PBF. The output `evidence_workbench/proof-output/peshawar-buildings.json` is local research data, not a source file. An existing extract is not overwritten. Run `--inspect` to validate it. If unavailable, the city still renders roads and displays the missing-data notice. After creating or changing a dataset, reload the city.

Open http://127.0.0.1:8216/city. Use City overview, select an incident, Focus incident, then zoom close (buildings appear below the overview threshold). Shift-drag pans. Follow vehicle is available only when an authorized connected route is present. Play/pause/restart remain visual playback; no lifecycle or fleet updates are made. Re-read the snapshot after Operations changes. The amber dashed proposal and the grey estimated off-road connectors are not actual dispatch or drivable streets.

## Rendering choices and limits

- Road ribbons and road class hierarchy are derived from the same topology; widths are illustrative, not mapped lane widths. Overview labels are existing synthetic zone names, not precise landmark labels.
- Buildings are extruded from closed OSM building ways; unsupported rings, missing refs, relation-only buildings and holes are not reconstructed. Heights use a numeric OSM `height` tag, then three metres per tagged level, then a six metre default. A 3x vertical exaggeration aids visualization. Terrain is flat. Building extraction is not a complete architectural model.
- The view fetches at most 4,000 nearby footprints at a time, prioritizing distance to the requested camera center; the count and window total are displayed. At wide zoom, buildings are not drawn. Procedural emergency vehicle meshes are intentionally enlarged at overview scale and do not represent surveyed vehicle dimensions.
- All movement is accelerated visualization of simulated route distance; no GPS, actual dispatch, live traffic, verified ETAs, or production allocation changes. The UI uses a snapshot, not continuous telemetry. Authorization is enforced by the existing scene endpoint when the snapshot is fetched.
- Data: © OpenStreetMap contributors, ODbL, https://www.openstreetmap.org/copyright. Source PBF SHA-256 and footprint JSON SHA-256 are retained. The supplied cached data is not bundled.

## Tests

```
uv run python -m pytest -q evidence_workbench/test_buildings.py evidence_workbench/test_city.py evidence_workbench/test_routing.py evidence_workbench/test_road_network.py
uv run pytest -q tests/jevcity
```

Fixture tests cover building geometry conversion, concave and invalid rings, height provenance, bounded windows, missing assets, read-only endpoint and existing city/routing authorization. Browser fixture testing was done using the software projection fallback; native WebGL, extraction against the cached Pakistan PBF and full-scale performance require user verification.
