# Live feed readiness and presentation checks

The live mode is a research demonstration, not a production emergency dispatch service.
Live external observations are context-only advisories and never create incidents (an
incident starts from an operator report); unit availability and dispatch are simulated.
A quiet local feed is a valid successful outcome.

## Verification

Run `uv sync --locked --python 3.13`, then
`uv run --locked --python 3.13 python -m tools.check_live_feeds`.
The command makes real HTTP requests through the actual feed adapters and writes
`live-feed-report.json` with HTTP statuses, upstream record counts when available,
filtered counts, and the weather snapshot. It fails if any configured provider fails,
with one exception: if GDELT answers HTTP 429 on every attempt (after the one allowed
retry), its row is `rate_limited` and the probe still passes. That means GDELT was not
verified on that run; the other providers are checked as before, and any other GDELT
error still fails. CI archives the same report. Zero locally matching records is not an API failure.

The `/api/feeds` advisory contract includes `source`, `retrieved_at`, `stale_at`,
and `stale`. Retrieval time is the last successful provider poll, not the article's
publication time. Advisories expire after two configured polling cycles; a failed
GDELT poll marks its retained cached advisories stale immediately while feed health
remains failed. Empty successful responses clear the cached advisories. Context is
never automatically promoted into an incident.

- Open-Meteo: current modeled weather at Peshawar, including rainfall rate derived
  from the reported interval. Heavy rain raises a flood-risk flag and advisory only:
  it is modeled weather, not a flood report, so it creates no incident.
- Open-Meteo air quality: modeled US index, PM2.5 and PM10 at Peshawar (CAMS ENSEMBLE data). A reading
  without an advisory. A missing, negative or non-numeric value fails the poll, so no reading is shown.
- USGS: real earthquake catalog; geographic and magnitude filters apply. Earthquakes
  are context only: no incident type describes them, so they create no incident,
  decision or unit assignment.
- GDACS: regional flood/seismic alerts; source dates are used when parseable. The search also returns events that
  have ended (`iscurrent` false); they are left out.
  Flood and earthquake alerts are both context only; neither creates an incident.
  These alerts are not verified city-level dispatch calls.
- ReliefWeb: context only; requires an approved `RELIEFWEB_APPNAME` shell variable
  (or repository Actions variable for CI). Without it, the live probe explicitly
  marks the source not configured. It is not evidence of a healthy API.
- OSRM: configure an approved `JEVCITY_OSRM_URL`; route preview uses the fastest
  returned alternative by estimated duration. This is not live traffic or GPS.

The public demo runs in mock mode with `JEVCITY_CONTEXT_FEEDS=1`: six of these sources (not GDELT and ReliefWeb)
are read for information only and shown on the Dashboard under **Real feeds**. The status of the last check of each
source is on its card, and `GET /api/health` counts the sources that answer. A source that fails does not make the
simulation unhealthy.

Start a local isolated demonstration with
`JEVCITY_FEED_MODE=live JEVCITY_AUDIT_PATH=:memory: uv run --locked --python 3.13 uvicorn jevcity.api.app:app --no-proxy-headers --port 8200`.
Check `GET /api/feeds`, use `POST /api/feeds/refresh`, inspect decisions and audit.
Do not infer source health solely from a green fixture test. Do not label a cached
or recorded event as current. Duplicate provider event IDs within a session are
ignored; advisories never enter the incident queue.

Provider records are untrusted. One malformed record (wrong type, missing or
non-finite number) is skipped and the rest of the reply is kept; only a reply that is
not a list of records fails the poll. A record repeated in one reply is shown once.
Only plain `http` and `https` links are kept, in every feed, and a title or place name
is cut to 300 characters. A pause that a provider asks for with `Retry-After` is
capped at one hour.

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
