# Live mode on free resources

How to run JevCity as live as it can be with nothing paid, what each live part is, and
what stays simulated. Verification of the feed adapters is in
[`LIVE_FEED_READINESS.md`](LIVE_FEED_READINESS.md); the scope is in
[`FOCUSED_DEMO_SCOPE.md`](FOCUSED_DEMO_SCOPE.md).

## Run it

```bash
scripts/run_live.sh            # starts OSRM if needed, then the API on 127.0.0.1:8200
scripts/run_live.sh --check    # report what is ready; start nothing
scripts/run_live.sh --build    # rebuild the dashboard first
```

The script sets `JEVCITY_FEED_MODE=live`, `JEVCITY_LAYA_MODE=live` and, when the router
answers, `JEVCITY_OSRM_URL=http://127.0.0.1:5000`. It binds `127.0.0.1` only. Open
`http://127.0.0.1:8200/`.

## What you need (all free)

| Need | Source | Cost | Status on this machine |
|---|---|---|---|
| Python 3.13, `uv`, Node and `pnpm` | open source | free | in place |
| Docker | Docker Desktop (personal use) or a free engine | free | in place |
| Road router | OSRM image `ghcr.io/project-osrm/osrm-backend` | free | container `jevcity-osrm` |
| Road data | OpenStreetMap, Geofabrik Pakistan extract (about 160 MB) | free (ODbL) | `~/osrm-data` (2.6 GB prepared) |
| Weather, air quality and flood forecast | Open-Meteo, no key | free for non-commercial use | live |
| Earthquakes | USGS catalog, no key | free | live |
| Disaster alerts | GDACS, no key | free | live |
| Natural events | NASA EONET, no key | free | live |
| News context | GDELT, no key | free | live (rate limited; retries once) |
| Map tiles (also in mock mode) | `tile.openstreetmap.org`, no key | free, light use only | live |
| Laya model | local checkpoint, runs on Apple Silicon (`mps`) | free | in place |
| ReliefWeb | needs an approved application name | free, but needs your approval request | not configured (`RELIEFWEB_APPNAME`) |

Each provider's own terms apply. Nothing here needs a credit card or an API key.

## What is live, and what is not

| Part | Live? | Note |
|---|---|---|
| Weather, air quality, flood forecast, earthquakes, disaster alerts, news | Live | context-only advisories; they never become incidents |
| Road routes and road-time ranking | Live data, free-flow | OpenStreetMap roads; no live traffic |
| Laya advice | Live model | the frozen confidence gates still apply, so it holds incidents for a human |
| Incidents | Operator reports | no free public emergency-incident feed exists |
| Unit position and availability | **Simulated** | static station coordinates; no free GPS source (Rescue 1122 has no public API) |
| Traffic | **Not available** | OSRM times are free-flow estimates |

## The live flow

1. Submit a manual report (the dashboard form, or `POST /api/simulation/incident` with
   `lat` and `lon`).
2. Live Laya answers. With the frozen gates the case is usually held:
   `HOLD_FOR_HUMAN`, no unit assigned. A report more than 15 km from the zone it names, or more
   than 50 km from Peshawar (setting `JEVCITY_SERVICE_RADIUS_KM`, which can only tighten
   the area), is also held, by its own rule, with the distance in the reason.
3. The operator dispatches: `POST /api/overrides` with `override_type=ASSIGN_RESOURCES`,
   `operator_id`, `reason`, `impact_ack=true`, `context_code`. The engine checks Laya's
   recommended unit types against the incident type. If they do not suit it (in 1 of 4
   identical live runs Laya recommended a traffic unit for a severe fire) it uses the policy
   table's types instead and says so in the record. Free units are then ranked by estimated
   road time, as in the automatic path.
4. `GET /api/incidents/{id}/routes/{resource_id}` returns the road geometry.
5. When the incident ends, `POST /api/incidents/{id}/resolve` (or a `DISMISS_INCIDENT`
   override) releases the unit.

## Demo data

To have something to browse, seed labelled demo incidents into a **local** server:

```bash
scripts/run_live.sh --demo                      # terminal 1: audit DB ~/.jevcity/demo-audit.db
uv run python scripts/seed_demo.py              # terminal 2: shows the plan, sends nothing
uv run python scripts/seed_demo.py --yes        # 28 incidents; --rounds N repeats it (max 10)
```

One round is 14 resolved incidents (units released), 4 dismissed false alarms, 4 dispatched
and still open (units deployed, routes on the map), and 6 left as the guardrail decided
(held for review under live Laya). Only the first round leaves incidents dispatched, so
`--rounds N` adds history without using up every unit. The seeder checks whether a unit was
really assigned: a dispatch that finds none (a shortage) is counted and shown as such. Incident types, zones and severities are mixed, positions
are real Peshawar coordinates inside each zone. It goes through the public API only (reports,
operator overrides, the resolve action), so every record passes the guardrail and the audit
chain. Each incident has `source_id` `demo-seed` and notes starting `[demo seed]`: it is
synthetic and labelled as such.

- The script refuses any host that is not loopback; it will not seed a deployed system.
- The audit log is append-only: seeded entries cannot be deleted. That is why `--demo` uses
  its own database; delete `~/.jevcity/demo-audit.db` to start over (with the server stopped).
- Incidents live in server memory. After a restart the dashboard is empty until you seed
  again; the audit log keeps the history and incident ids continue where they stopped.

## Stop and clean up

`Ctrl-C` stops the API. The router keeps running (`docker stop jevcity-osrm`;
`docker rm -f jevcity-osrm` and `rm -rf ~/osrm-data` remove it).

## Real feeds beside the simulation

Live mode replaces the simulated city, so the Presenter scenarios and the simulated trips are off in it. To show real
public data and keep both, stay in mock mode and set `JEVCITY_CONTEXT_FEEDS=1`:

```bash
JEVCITY_CONTEXT_FEEDS=1 uv run uvicorn jevcity.api.app:app --no-proxy-headers --port 8200
```

The Dashboard then has the buttons **Simulated cases** and **Real feeds**. The server reads weather, air quality,
river flow, earthquakes, disaster alerts and natural events every five minutes, for information only. GDELT is left out
because it often refuses shared addresses, and ReliefWeb because it needs an approved name. The regular checks are about
900 requests a day to Open-Meteo, whose free limit for non-commercial use is 10,000. `POST /api/feeds/refresh` adds more,
at most one check every 30 seconds.

## Not for public hosting

The public demo is a separate setup (`deploy/aws`, `vercel.json`): with a sign-in, simulated cases, the real feeds beside
them for information only, and Laya on AWS Lambda.

Do not expose this stack. The local Laya model needs Apple Silicon, the Pakistan router
needs several GB of RAM, and the dashboard sends no bearer token, so an exposed API would
have no authentication. Hosting is a separate decision.
