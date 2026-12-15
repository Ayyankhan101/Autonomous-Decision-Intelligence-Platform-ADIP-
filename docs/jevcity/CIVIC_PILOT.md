# Civic incident review

Open the React Civic Command Center and choose **Open incident review**. The
review workspace reads the server's incident, decision, fleet, and audit
records. **Return to rehearsal** restores the offline fixture workspace.
Rehearsal sends no API requests.

The review shows the first report's source and ID. Inferred incidents show the
provider observation time when supplied and the retrieval time. Reports from
replay and simulation have their own labels. The map omits records without
coordinates. Unit availability and allocations are simulated. Road-route
results, when available, come from the configured OSRM service.

## Local acceptance

```sh
uv sync --locked
(cd dashboard && pnpm install --frozen-lockfile && pnpm build)
(cd dashboard/e2e && npm ci)
uv run --locked python -m dashboard.e2e.pilot_server
```

The fixture server listens on loopback and uses an in-memory audit log. It
loads a recorded weather response and one simulated report. In another
terminal, run `npm --prefix dashboard/e2e run pilot`. The Chromium test checks
the API-backed workflow at phone, tablet and desktop widths.
To verify real road geometry using a local Peshawar OSRM instance, start the
fixture server with `JEVCITY_TEST_OSRM_PORT` set to its loopback port and run
the browser test with `PILOT_EXPECT_ROAD_ROUTE=1`.

## Backend evidence walkthrough

Run from the repository root after building the dashboard. Open the Civic URL
printed by the runner beside the terminal. The runner starts a fresh
loopback fixture server and saves the API responses in a private temporary
directory. It owns the process and database it restarts.

```sh
uv run --locked --python 3.13 python -m dashboard.e2e.backend_demo --walkthrough
```

Add `--osrm-port PORT` for an approved local OSRM instance with Peshawar map
data. This makes a successful road route required. Without this argument the
runner checks that unavailable routing returns no geometry. Omit
`--walkthrough` for an unattended verification run.

1. Select the flood case to show provenance from a recorded Open-Meteo
   observation. The observation and the derived incident are separate.
2. Select the fire case. Match its simulated report and incident IDs with
   the terminal, then compare severity, mock LayA advice, deterministic rule
   and decision, and simulated unit assignment. Open `incident.json` and
   `decision.json` from the printed evidence directory to inspect both
   API responses.
3. If OSRM is configured, match the on-screen road route to `route.json`.
   OSRM estimates travel time from its road data. Unit positions are simulated.
4. Verify the audit chain, press Enter in the terminal to restart the owned
   backend, and reload the same Civic tab. The runner compares the incident
   and decision, exact audit entries, and chain verification before and after
   restart. Press Enter again to stop the demo.

## Private staging

Use `JEVCITY_READ_ONLY=1` on the dedicated review instance. It rejects API
mutations, including simulation controls, overrides and manual source refresh.
Automatic feed ingestion and audit recording continue on a live-configured
server. Keep the ordinary development instance separate if write access is
needed.

For authorized users, put the review instance behind an authenticated access
proxy. Restrict direct access to the instance and have the proxy inject the
configured `ADIP_API_TOKEN` into backend API requests. The token belongs on
the server side. Verify denied access and audit backup recovery in the
deployment environment before using real incident data.

### Authenticated staging on this machine

With Nginx, `htpasswd`, a built dashboard, and Playwright installed, run:

```sh
uv run --locked python -m dashboard.e2e.private_staging \
  --state-dir "$HOME/.local/state/adip-civic-staging" --port 18358
```

The runner binds the proxy to loopback. It creates a private state directory
with generated browser credentials in `browser-auth.json`, a separate backend
token, and a durable SQLite database. The proxy authenticates the page and API
requests before forwarding them through a Unix socket. Use recorded and
simulated reports in this profile. A shared server needs an approved host,
HTTPS, and organization-managed access.

The drill captures the authenticated dashboard snapshot and verifies the audit
chain, backs up SQLite while the server is running, force-stops the backend,
and compares the recovered snapshot through the same proxy. It then restores
the backup into a separate database, verifies the same
records again, and runs the browser suite against that restored instance.
The report and browser evidence are saved in a new `recovery-*` subdirectory.

To leave the original staging instance available for review, run the same
command with `--serve` and sign in at
`http://127.0.0.1:18358/dashboard?mode=pilot` using the generated browser
credentials. Stop it with Ctrl-C. This stops the owned proxy and backend and
leaves the database, backups, and logs available for another run.
From another terminal, the running proxy also accepts this shutdown command:

```sh
nginx -p "$HOME/.local/state/adip-civic-staging" \
  -c "$HOME/.local/state/adip-civic-staging/nginx.conf" -s quit
```

The staging runner stops the backend when the proxy exits.

### Live-provider staging

Use a different directory and port for the live profile. It starts the actual
feed daemon and never seeds fixture reports. The live and fixture profiles
have separate credentials and databases.

```sh
uv run --locked --python 3.13 python -m dashboard.e2e.private_staging \
  --state-dir "$HOME/.local/state/adip-civic-live" --port 18359 --live-feeds --serve
```

The enabled public sources are Open-Meteo, USGS and GDACS. ReliefWeb is
optional and receives traffic only when an approved `RELIEFWEB_APPNAME` is
configured in the server environment. The staging API stays read-only and
uses clearly labeled mock LayA advice while the native checkpoint gate fails.

From another terminal, run:

```sh
uv run --locked --python 3.13 python -m tools.check_live_feeds \
  --output "$HOME/.local/state/adip-civic-live/live-feed-result.json"
uv run --locked --python 3.13 python evals/run_jevcity_eval.py \
  --file fixtures/jevcity_decisions.jsonl --strict --repeats 2
```

The feed probe reads the authenticated daemon's status. It makes no additional
provider requests and fails for an unhealthy enabled source. Zero regional
matches is a passing poll when the provider returned usable data. To repeat
the check, choose a new output filename. The strict native run preserves C4's
accuracy minimum of 0.70 and ECE maximum of 0.15.

Stop the live runner with Ctrl-C or send `nginx -s quit` using the live
directory's configuration as shown above. This leaves the fixture instance
and both databases available. Restart the same live profile to resume.

The separate live-feed and native LayA acceptance gates still apply. The
workspace supports supervised review in staging. Dispatch and real unit tracking
require agency integrations.

## Audit recovery drill

Set `JEVCITY_RECOVER_SESSION=1` with a durable `JEVCITY_AUDIT_PATH` on a
single-process server. A checkpoint holds reports, incident and decision
records, fleet assignments, and the state needed to continue processing.
Successful actions commit their audit entries and the checkpoint together.
Restart with the same file and feed mode to recover the last committed state.
An older audit-only database can start a new session. Its historical audit
entries cannot reconstruct the old queue. Uploaded image bytes and transient
What-If results are outside session recovery.

Take an SQLite online backup and keep it on protected storage. The file now
contains incident reports as well as audit records. Restore into a new file and
start an isolated read-only instance with recovery enabled. Check SQLite
integrity, confirm the audit chain, and compare the latest decisions and unit
assignments against the backup manifest. Keep the original database for
rollback. When switching to a build without session recovery, use a separate
database copy to preserve a matching checkpoint and audit history for roll-forward.

Run `uv run --locked python -m dashboard.e2e.pilot_restart` after building the
dashboard and installing browser dependencies. The test kills the server,
starts a fresh process against the same temporary database, compares the API
records and audit chain, and opens the restored queue in Chromium.
