# tools/

One-shot generators and exporters. None are imported by the API at runtime.

| Script | Purpose | Run |
|---|---|---|
| `gen_ml_dataset.py` | Deterministic seed-sweep of simulator sessions → `datasets/jevcity/ml/dataset.jsonl` (labels come from the generator's own severity-hint mapping, so ML scores are self-consistency checks, not field accuracy). | `uv run python tools/gen_ml_dataset.py` |
| `gen_jevcity_fixtures.py` | Deterministic Laya fixture generator for the C4 eval. | `uv run python tools/gen_jevcity_fixtures.py` |
| `export_audit.py` | Export the append-only audit log as JSONL. | `uv run python tools/export_audit.py` |
| `gen_peshawar_roads.mjs` | Raw Overpass JSON → `dashboard/src/data/peshawarRoads.ts` (City Ops road network). | see below |

## Road network provenance (`gen_peshawar_roads.mjs`)

The City Ops roads are derived from **OpenStreetMap** data © OpenStreetMap contributors,
available under the **ODbL** (<https://www.openstreetmap.org/copyright>); the on-screen
attribution must stay.

The raw Overpass response is not committed. To regenerate:

```
[out:json][timeout:60];
way["highway"~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"](33.95,71.45,34.06,71.68);
out geom;
```

Save the JSON (e.g. `overpass.json`), then:

```bash
node tools/gen_peshawar_roads.mjs overpass.json dashboard/src/data/peshawarRoads.ts
```

The script projects to scene units around the Peshawar centre (lat 34.008, lon 71.578, scale 95)
and clips to the scene square; re-running with a newer extract changes the committed file. It keeps
every vertex and rounds to whole metres. Two roads are connected only when they share the exact point,
so do not simplify or round further: the simulated units would lose their routes.

With `peshawarLocal.json` as the output, the script adds the local streets of the extract that the file
does not have yet, and changes no other row. `dashboard/src/data/GEODATA.md` has the query and the dates.
`tests/jevcity/test_roads.py` checks that the roads are still one network and that places near the centre
of each zone still have a route.

## Rebuilding `report.pdf`

`report.md` is the source of truth for the technical report. After editing it, regenerate the PDF
with `npm run report-pdf` from `dashboard/e2e` (needs `pandoc` and Playwright's Chromium; setup is
in `dashboard/e2e/README.md`).
