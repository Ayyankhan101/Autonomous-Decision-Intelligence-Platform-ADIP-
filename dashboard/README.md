# JevCity Dashboard

React + TypeScript + Vite + Tailwind front end for the JevCity API (port 8200).

## Pages

`?view=<page>` opens a page. The plan for each page is in
[`../docs/jevcity/PRODUCT_UI.md`](../docs/jevcity/PRODUCT_UI.md).

- **Dashboard** — five counts for the city, the cases that need attention, recent activity.
- **City Operations** — Leaflet map of the 5 Peshawar zones with priority-colored incident
  pins, the incident and fleet lists, and the case panel (upstream ML triad signals, Laya
  advisory vs deterministic policy split, the policy checks, the units compared, vision
  evidence, and the human override and close dialogs with impact tier + acknowledgement
  for HIGH-tier overrides). The map can be switched to the 3D city.
- **3D City View** — the daytime 3D city (lazy-loaded) of the same polled data: OSM road
  network, incident pins, unit marks, assignment routes, and a View panel. It has no
  actions of its own: **Override** opens the shared override dialog. Road geometry
  comes from OpenStreetMap (ODbL), see [`../tools/README.md`](../tools/README.md).
- **Presenter** — two simulated scenarios told step by step on the real decision engine.
- **Decision History** — the stored decisions with filters and a record page (Decisions),
  and counts and simulated times as charts (Reports).
- **Trust & Audit** — Overview, Decision trace, Policy checks, Fairness (counts only) and
  the Audit chain with the hash check and a test on an edited copy.
- **Settings** — simulation controls (start/pause/reset with seeds, bad data, second
  emergency), AI model modes, policy position, the table of roles and System
  Diagnostics.

There is no What-If page (the routes remain). With `JEVCITY_LOGIN=1` the dashboard opens on
a sign-in page.

## Run

```bash
pnpm install
pnpm dev        # http://localhost:5173, proxies /api → http://localhost:8200
pnpm build      # tsc -b + production bundle → dist/ (served by the API at /)
pnpm lint       # oxlint
pnpm test       # vitest (pure logic: routing, KPIs, theme, decision selection)
# browser checks of the built dashboard (Playwright, separate package): see e2e/README.md
```

The API mounts `dist/` at `/` when it exists (`StaticFiles`), so a plain
`uvicorn jevcity.api.app:app --no-proxy-headers --port 8200` serves the built dashboard with no extra
process. The API has 43 routes; each one names its permission in
`ROUTES` in `jevcity/api/access.py` — the mount never adds `/api/*` routes.

The dashboard polls one `GET /api/dashboard` bundle every 1.5 s and `GET /api/feeds` every
30 s; a `429` backs off by `Retry-After` instead of showing UNREACHABLE. It does not send a
bearer token, so with `ADIP_API_TOKEN` alone it cannot load: use `JEVCITY_LOGIN=1` for sign-in (see
[`../docs/jevcity/USER_GUIDE.md`](../docs/jevcity/USER_GUIDE.md)).

Types in `src/types/api.ts` mirror `schemas/*.json` (additive-only contract).
