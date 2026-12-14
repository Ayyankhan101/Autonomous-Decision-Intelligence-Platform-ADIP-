# Live feed readiness and presentation checks

The live mode is a research demonstration, not a production emergency dispatch service.
Live external observations may generate **inferred** incidents; unit availability and
dispatch are simulated. A quiet local feed is a valid successful outcome.

## Verification

Run `uv sync --locked --python 3.13`, then
`uv run --locked --python 3.13 python -m tools.check_live_feeds`.
The command makes real HTTP requests through the actual feed adapters and writes
`live-feed-report.json` with HTTP statuses, upstream record counts when available,
filtered counts, and the weather snapshot. It fails if any configured provider fails.
CI archives the same report. Zero locally matching records is not an API failure.

- Open-Meteo: current modeled weather at Peshawar, including rainfall rate derived
  from the reported interval. A flood-risk suggestion is not a confirmed flood.
- USGS: real earthquake catalog; geographic and magnitude filters apply. Mapping
  earthquakes to traffic disruption is a research inference, not a traffic observation.
- GDACS: regional flood/seismic alerts; source dates are used when parseable.
  These alerts are not verified city-level dispatch calls.
- ReliefWeb: context only; requires an approved `RELIEFWEB_APPNAME` shell variable
  (or repository Actions variable for CI). Without it, the live probe explicitly
  marks the source not configured. It is not evidence of a healthy API.
- OSRM: configure an approved `JEVCITY_OSRM_URL`; route preview uses the fastest
  returned alternative by estimated duration. This is not live traffic or GPS.

Start a local isolated demonstration with
`JEVCITY_FEED_MODE=live JEVCITY_AUDIT_PATH=:memory: uv run --locked --python 3.13 uvicorn jevcity.api.app:app --port 8200`.
Check `GET /api/feeds`, use `POST /api/feeds/refresh`, inspect decisions and audit.
Do not infer source health solely from a green fixture test. Do not label a cached
or recorded event as current. Duplicate provider event IDs within a session are
ignored; advisories never enter the incident queue.

## Remaining access and evidence

NASA FIRMS requires a MAP_KEY; NHMP and PDMA advisories require a verified
machine-readable contract and permission before automated ingestion. Rescue 1122
live dispatch access has not been established. These are not enabled or represented
as tested sources. See https://apidoc.reliefweb.int/ and
https://firms.modaps.eosdis.nasa.gov/api/ for provider access requirements.
Native LayA evaluation runs separately on Apple Silicon; a green portable job is
not evidence that the live checkpoint meets the accuracy/calibration gates.
Browser end-to-end, approved OSRM connectivity, and a genuine recorded-event replay
remain separate presentation evidence requirements.
