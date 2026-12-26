# Peshawar scene data

© OpenStreetMap contributors. Database licensed under ODbL 1.0.
https://www.openstreetmap.org/copyright
https://opendatacommons.org/licenses/odbl/1-0/

Retrieved through https://overpass-api.de/api/interpreter on 2026-12-20 and 2026-12-26. Buildings and the first set of
local streets: bounding box south 33.999, west 71.550, north 34.020, east 71.590.

- peshawarBuildings.json contains 1,091 closed building ways. Three unclosed ways were excluded from 1,094 results. Source timestamp 2026-12-20T17:14:58Z.
- peshawarLocal.json contains 2,970 local streets.
  - 2,094 residential, unclassified, living_street and service ways of the bounding box. Source timestamp 2026-12-20T17:21:06Z.
  - 876 residential, unclassified and living_street ways within 1,200 m of the centres of the north, south, east and west zones. Source timestamp 2026-12-26T08:10:35Z.
- peshawarRoads.ts contains 1,749 pieces of main roads and their slip roads, and has its own OSM attribution. Bounding box south 33.95, west 71.45, north 34.06, east 71.68, cut to the scene square. Source timestamp 2026-12-26T08:11:38Z.

The second query for the local streets, one line for each zone centre. `tools/README.md` has the query for the main roads and the command for both files:

```
[out:json][timeout:90];
(
way["highway"~"^(residential|unclassified|living_street)$"](around:1200,34.036,71.565);
way["highway"~"^(residential|unclassified|living_street)$"](around:1200,33.979,71.565);
way["highway"~"^(residential|unclassified|living_street)$"](around:1200,34.010,71.640);
way["highway"~"^(residential|unclassified|living_street)$"](around:1200,34.015,71.495);
);
out geom;
```

Outside these areas only main roads are drawn. The real city has more streets there.

Building rows contain OSM way ID, source height in metres (zero means unavailable), then alternating x/z coordinates. Street rows contain ID followed by alternating x/z coordinates. Coordinates are integers projected by x=(longitude-71.578)*95000 and z=(34.008-latitude)*95000. Divide by 1000 for the existing scene coordinate system. This preserves map alignment, but is an approximate local projection, unsuitable for survey measurements.

Only two buildings have height or levels information. Other heights use deterministic two-to-five-storey estimates at 3.2 metres per storey. Rendered heights use 1.6× vertical exaggeration. Procedural infill, vegetation, furniture, facade texture and shadows are illustrative scenery. They are not surveyed assets. Terrain is a level presentation surface with edge relief, without an elevation dataset.

Vehicles and incident effects are procedural project geometry. No third-party GLB models, paid services or new dependencies were introduced. Smoke, water and congestion symbols do not encode physical predictions.

The street sketch follows connected extracted street segments, ignores turn and one-way restrictions, and snaps endpoints. It is labelled illustrative, cannot claim fastest navigation, and never authorizes dispatch. Provider routes remain the preferred route source when the existing OSRM integration is configured.
