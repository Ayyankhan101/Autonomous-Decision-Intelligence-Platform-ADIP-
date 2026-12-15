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
