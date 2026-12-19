# JevCity Command Center Dashboard

React + TypeScript + Vite + Tailwind front end for the JevCity API (port 8200).

Open **[Dispatch](DISPATCH.md)** at `/dashboard`. Choose **JevCity → Presenter** or open `/dashboard?mode=presenter` for the read-only walkthrough.

## Views

- **Command Center** — Interactive 3D map with a Leaflet fallback and selectable 2D view of the 5 Peshawar zones with priority-colored incident
  pins, fleet availability bars, incident inspector (upstream ML triad signals, Laya
  advisory vs deterministic policy split with divergence alert, matched rules, resource
  assignments, vision evidence), simulation controls (start/pause/reset with seeds, inject
  incident, inject bad data, second emergency), policy sandbox, and the human override
  modal (operator + reason enforced, impact tier + acknowledgement for HIGH-tier overrides).
- **What-If Sandbox** — counterfactual scenarios with `dry_run` / `audit_written=false` /
  `live_state_mutated=false` badges, delta vs live baseline, stored-result re-fetch
  (renders `SANDBOX EXPIRED` on 404).
- **Audit Trail** — live `GET /api/audit` stream with actor/action/before-after, full
  Laya metadata block, entry and previous hashes, and the hash-chain verifier.
- **City Ops** — read-mostly 3D view (lazy-loaded) of the same polled data: OSM road
  network, incident pins, unit markers, assignment routes, heat overlay. It has no actions
  of its own: **Override** opens the Command Center's override modal, **Open in Command**
  jumps to the inspector. Road geometry comes from OpenStreetMap (ODbL), see
  [`../tools/README.md`](../tools/README.md).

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
`uvicorn jevcity.api.app:app --port 8200` serves the built dashboard with no extra
process. The route set is frozen (30 routes, ledger in
`tests/jevcity/test_audit_phase4.py::FROZEN_ROUTES`) — the mount never adds `/api/*` routes.

The dashboard polls one `GET /api/dashboard` bundle every 1.5 s and `GET /api/feeds` every
30 s; a `429` backs off by `Retry-After` instead of showing UNREACHABLE. It does not send a
bearer token, so it needs an API without `ADIP_API_TOKEN` (see
[`../docs/jevcity/USER_GUIDE.md`](../docs/jevcity/USER_GUIDE.md)).

Types in `src/types/api.ts` mirror `schemas/*.json` (additive-only contract).
