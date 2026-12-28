# JevCity User Guide

**What it is, who it is for, how to drive it, and where it stands today.**

JevCity is the incident-triage vertical of the Autonomous Decision Intelligence
Platform (ADIP). It simulates city incidents (fire, accident, flood, traffic spike),
runs each through an ML + Laya decision pipeline, and puts a **deterministic policy
guardrail** in final authority: *Laya proposes; the guardrail decides.* Every
decision is written to an append-only, hash-chained audit log.

Run it locally, drive it from a browser dashboard, and verify every claim against
checked-in artifacts.

New here? The [Quick start](#quick-start) gets you from clone to a live incident
decision in under 5 minutes. Looking for API contracts? See [`API.md`](API.md).
Preparing a demo? See [`DEMO_RUNBOOK.md`](DEMO_RUNBOOK.md).

---

## Who it is for

| Reader | What this guide gives you | Companion doc |
|---|---|---|
| **Operator** (demo driver, student presenting) | Quick start, the pages, sign-in and roles, incident lifecycle, overrides, policy position, vision evidence, troubleshooting | [`DEMO_RUNBOOK.md`](DEMO_RUNBOOK.md) — exact clicks, seeds, pass criteria |
| **Evaluator** (grader, reviewer) | Status snapshot with every number traceable to a checked-in artifact | [`QA.md`](QA.md) (findings), [`ERRATA.md`](ERRATA.md) (plan-vs-repo resolutions) |
| **Contributor** | Where tests, lint, contracts, and architecture live | [`ARCHITECTURE.md`](ARCHITECTURE.md), [Contributor appendix](#contributor-appendix) |

---

## Live mode (workstream B)

Run against real free public feeds (no API key):

```bash
JEVCITY_FEED_MODE=live uv run uvicorn jevcity.api.app:app --no-proxy-headers --port 8200
```

For everything live at once (feeds, local OSRM road routing, live Laya) with free resources only, run `scripts/run_live.sh`; what is live and what stays simulated is in [`LIVE_MODE.md`](LIVE_MODE.md).

What changes in live mode:

- **Header**: wall-clock PKT (UTC+5) replaces simulated clock; the tag says **Live Feeds**, not **Simulation Environment**; seeds hidden.
- **Outside feeds** (Settings page): weather chip (temp/precip/flood risk), GDACS chip (the alerts of the last check, not a sum over every poll) and every GDACS alert, plus one headline from each other advisory source. The page credits the data where it shows it: "Weather data by Open-Meteo.com (CC BY 4.0)" and "News data: the GDELT Project", each with a link.
- **Incident stream**: operator reports only. Every live source (Open-Meteo rain, GDACS floods and earthquakes, USGS, ReliefWeb) is a context-only advisory and never becomes an incident.
- **Station coords**: 17 Peshawar units at real Rescue 1122 / fire-station / police-post coords (static until real GPS telemetry available).
- **Report incident** (City Operations): the person's report goes through the same validation + trust path.
- **Circuit breaker**: 3 consecutive feed failures → held open, probe after cooldown; dashboard shows feed status honestly, never fakes green.

Honest labeling: traffic synthetic (weather-modulated); Rescue 1122 CPS integration pending — no public API.

Mock mode (`JEVCITY_FEED_MODE=mock`, default) keeps the full deterministic seeded pipeline for demos, evals, and CI.
To see real public data **beside** the simulation, see [How to switch between the simulated cases and the real feeds](#how-to-switch-between-the-simulated-cases-and-the-real-feeds).

### Audit persistence

The audit store is durable by default: `build_engine` writes a SQLite hash chain to `jevcity/audit/audit.db` (anchored to the repo root, independent of the working directory; env override: `JEVCITY_AUDIT_PATH=/path/audit.db`; `:memory:` for throwaway runs; gitignored via `jevcity/audit/*.db*`). The SHA-256 chain survives restarts — reopen `AuditLog` on the same path and `/api/audit/verify` still reports ok, with entry numbering continuing where it left off. The DB file is gitignored (`.gitignore:15`); tests pin `:memory:` via an autouse conftest fixture so runs stay isolated.

### Bearer token (API clients only)

Setting `ADIP_API_TOKEN` makes every `/api/*` call require `Authorization: Bearer <token>` (constant-time compare; unset = open dev mode; a variable that is set but empty, or only spaces, stops the start with a message). The bundled dashboard does **not** send that header (a token baked into a browser bundle is not a secret), so with the token set and sign-in off, a person cannot use the UI: it opens a page that says a person cannot sign in here. For people, turn on sign-in (next section). Then the token stays for programs, and it has every permission.

### Sign-in and roles

Sign-in is **off** by default. The app is then an open demo: nobody signs in, every action is allowed, and the account menu in the header says "Open demo".

To turn it on, make an account on the command line, then start the server with `JEVCITY_LOGIN=1`. Accounts are never made over HTTP, and there is no default account:

```bash
# asks for the password twice (10 to 256 characters)
uv run python -m jevcity.api.access add <user-name> --role admin --name "Full Name"
JEVCITY_LOGIN=1 uv run uvicorn jevcity.api.app:app --no-proxy-headers --port 8200
```

- `--role` is one of `admin`, `manager`, `operator`, `reviewer`, `auditor`. `--name` is the name that the app shows
  (default: the user name). A user name has 1 to 64 characters from `a-z`, `0-9`, dot, dash and underscore, starts
  with a letter or a digit, and is lower-cased. `system` and `operator` are reserved.
- `list`, `remove <user-name>` and `password <user-name>` do the rest. `--password-stdin` reads the password from one
  line of standard input. Changing a password or removing an account ends its sessions at once.
- The accounts are in `jevcity/audit/accounts.db` (readable by its owner only). `JEVCITY_ACCOUNTS_PATH` moves the
  file, and the command and the server must use the same value.
- With sign-in on and no account, the server logs a warning, and nobody can sign in.
- Any value of `JEVCITY_LOGIN` other than `1`, `0` or empty stops the start-up, so a typo such as `true` cannot leave
  the app open.

The first thing a person sees is the sign-in page. A session lasts 12 hours (2 hours on the public demo), and **Sign out** is in the account
menu. Five wrong tries for one name from one address within five minutes, or twenty from one address, make the page
wait; it shows how long. The count is kept in the memory of the server process.

| Role | May |
|---|---|
| Administrator, Manager | Everything that the other roles may do, and change the policy position and control the simulation, the AI modes and the feeds |
| Operator | Report an incident (also by placing it on the map) and add an image to it; close an incident |
| Reviewer | Sign a decision (approve, change, reject or ask for another check); run the checks of the audit chain |
| Auditor | Run the checks of the audit chain, including "Check the audit log" in Settings, under System Diagnostics. Everything else is read-only |

Everyone who is signed in can read every page. The other permissions are `policy` (change the policy position) and
`simulate` (control the simulation, the AI modes and the feeds); only the Administrator and Manager roles have them.
The account menu lists what your role may and may not do, and Settings has a table of all roles, taken from the
server. A control that your role may not use stays on the page, switched off, with the reason next to it. The server
refuses the request as well.

Two things follow from this table:

- A Presenter scenario starts a session and sends a report, so it needs `simulate` and `report`. An Operator cannot
  run one, but can follow an incident of the session.
- A reject closes the incident (it is the override `DISMISS_INCIDENT`). A Reviewer may sign it, although a Reviewer
  cannot use **Resolve incident**.

With sign-in on, the name in the audit log is the user name of the person who is signed in. The sign-in is for a
local simulation. Nothing here makes the system ready for real emergencies.

### Guard limits (rate limit + body cap)

`/api/*` runs through one guard: a body over 64 KiB (a picture upload: over `JEVCITY_MAX_BODY_BYTES`, default 10 MiB) → **413**, by `Content-Length` and also by the bytes that arrive; then a per-client token bucket `JEVCITY_RATE_LIMIT` (requests/min per client IP, default 180) → **429** with `Retry-After`; then sign-in or bearer auth (§above). `JEVCITY_RATE_LIMIT=0` disables the limiter. Non-`/api` paths skip all three. The upload payload itself is also capped inside `decode_b64` (PNG/JPEG/WebP ≤ 5 MB).

---

## What JevCity is

A seeded, deterministic simulation city feeds incidents through this pipeline
(details in [`ARCHITECTURE.md`](ARCHITECTURE.md)):

```
simulation (seeded clock, no host wall-clock)
  → ingestion.validate      hard-reject malformed input, soft-flag the rest
  → ingestion.correlate     group reports into incidents, detect contradictions
  → features.engineer       simulated-time features
  → ML triad                severity · traffic · anomaly (local, versioned)
  → Laya adapter            mock | cache | live  — the advisory layer
  → guardrail               16 invariants; final authority (Invariant 10)
  → allocation              greedy dispatch from the resource pool
  → decision record         → append-only hash-chained audit
```

Key ideas:

- **Propose/decide split.** Laya (a typed-decision model, Apache-2.0, on this computer via
  `laya-mlx` or on AWS for the public demo) proposes; deterministic policy
  rules decide. Laya can be wrong, time out, or be swapped out entirely —
  decisions still land, or fail closed, with the reason recorded.
- **Trust but verify.** Per-stream trust scoring downweights suspicious report
  sources; a Sybil-flood injector exists so you can watch it work.
- **Override friction.** A human can override any decision, but the server
  grades the override's projected impact into `LOW`, `HIGH`, or `BREAK_GLASS`
  tiers and demands acknowledgment/justification proportional to the risk.
- **What-If sandbox (API only).** Ask "what if an ambulance disappears?" without
  touching live state — sandboxes never write audit and never mutate the simulation.
  The dashboard has no What-If page any more.
- **Vision evidence.** Attach a photo; a local VLM extracts structured facts
  (`VisionFacts`) that flag mismatches as *evidence, never authority* — the
  guardrail and ML triad stay in charge.
- **Honest failure.** Model gates are deliberately left at their measured
  (uncalibrated-confidence) values — see [ERRATA C4](ERRATA.md). The system
  reports what it measured, not what the plan hoped.

---

## Quick start

Prereqs: Python 3.11 or newer, [`uv`](https://docs.astral.sh/uv/), and Node 20+ with `pnpm` for the
dashboard. The repository holds no prebuilt dashboard, so build it once:
`cd dashboard && pnpm install && pnpm build`. Without it the API runs alone.

```bash
# 1. Start the API (serves the dashboard too, when dashboard/dist exists)
uv run uvicorn jevcity.api.app:app --no-proxy-headers --port 8200
```

Open **http://localhost:8200** (the landing page) and choose the dashboard, or open
**http://localhost:8200/dashboard**. The dashboard opens on the Dashboard page.

```bash
# 2. Header: press "Simulation Paused · Start". This starts the clock and simulated travel.
# 3. City Operations → Report incident → What happened: Fire, How serious: Severe,
#    Zone: North → Send report
```

Within a second you should see: the new case in the City Operations list (`inc-00001` on a fresh audit log; ids
continue after a restart), a case panel with the severity, Laya's advice and the final policy decision as separate
parts, a fire truck assigned if policy approved the case, a record in Decision History, and an entry in the audit
chain (Trust & Audit → Audit chain). That is the whole pipeline, end to end. With sign-in on, sign in first (see
"Sign-in and roles").

Prefer live development mode with hot reload:

```bash
uv run uvicorn jevcity.api.app:app --no-proxy-headers --port 8200   # terminal 1
cd dashboard && pnpm install && pnpm dev         # terminal 2 → :5173, proxies /api
```

---

## The pages

The sidebar lists seven pages. `?view=` in the address opens one (`dashboard`, `operations`, `cityops`, `flow`,
`history`, `audit`, `settings`). Units, positions, trips and travel times on every page are simulated and never
come from GPS, and no report reaches a real emergency service.

| Page | What it is for |
|---|---|
| **Dashboard** | Five numbers (active incidents, high-priority incidents, awaiting review, available units, average simulated travel time from the start of a trip to its arrival, the same "Travel" time as in Reports). Select one to open the matching list. **Needs attention** puts the cases that wait for a person first. **Recent activity** lists what was recorded for the current incidents. Both lists start short. **Show all** opens the rest, and a case that waits for a person is always shown. When the server also reads the real public feeds, the buttons **Simulated cases** and **Real feeds** are at the top. |
| **City Operations** | A map (2D Map or 3D City), the lists of incidents and fleet with filters, **Report incident**, and the case panel for the case you open. On the 2D map, units that wait at a station are counted beside the name of the zone, and incidents that would cover each other are one mark with a number. Zoom in to see each of them. A white house marks a station, with the sign of its units, or with a number where several stations are close together. Select it to zoom in. In the simulation the stations are made up, and they appear when the simulation has started. **Layers** hides them. **Legend** explains the letters and colours. |
| **3D City View** | The city in 3D, full width. Drag to turn it, right-drag to move it, scroll to zoom. The buttons at the side do the same: **Turn / Move** sets what a drag does, and others zoom, turn, tilt and open full screen. With the keyboard, the arrow keys move the view, Shift with an arrow key turns it, and + and - zoom. Units on a trip are drawn as vehicles that drive along the roads. Far away they are drawn larger than they are, so that they can be seen. Select a vehicle or an incident to read its details. The houses are the stations of the 2D map, in the colour of their service: select one to go there. The **View** panel is closed at first. It has Whole city and Old city, and inside it the open incidents, the units on a trip (select one to follow it), what to show (Stations, Routes, Background traffic (illustrative), Trees, Place names) and the graphics quality. The scene is a simplified drawing: roads and old-city outlines come from OpenStreetMap, and other buildings, heights, trees and traffic are illustrative. Do not use it to find a route. On a computer without a graphics chip the 3D city starts at low quality, opening it can take several seconds, and the Presenter starts on the 2D map. |
| **Presenter** | One report told as a story, step by step, on the real decision engine. Choose **A: Verified emergency** or **B: Reports disagree**, or follow any incident of the session. The timeline has seven stages, and the counter uses the same numbers. Space plays or pauses, and the arrow keys change the step. If you move the 3D city to another place, the camera stays there until you press **Follow the story**. Turning and zooming do not stop the story. A scenario starts a new session and needs the `simulate` and `report` permissions. |
| **Decision History** | Tab **Decisions**: every stored decision, with search and filters (stored dates, which are UTC dates, type, zone, policy result, human decision, case state, source, "This run only" on by default), a record page for each row, and export of the matching rows as CSV or JSON. Tab **Reports**: counts and simulated times as charts, each with a table view. |
| **Trust & Audit** | Tabs **Overview** (what protects a decision, and the state of each safeguard), **Decision trace** (one decision from report to outcome, and who acted), **Policy checks** (how often each of the eight checks passed, asked for a person or failed), **Fairness** (counts for each zone, no verdict), **Audit chain** (the check of every hash, and the test on an edited copy). |
| **Settings** | The simulation and the AI models (the mode for recommendations and for image analysis; a model's status is shown only for the mode that is selected now, and after a switch the page says that the mode has not answered yet), simulated travel and its speed, policy position, outside feeds (with a note that the 2D map loads its tiles from OpenStreetMap), the table of roles, and **System Diagnostics** for administrators: the backend, both AI models, the check of the audit log, and the checks that the backend runs on itself (refreshed every 30 seconds while the page is open). |

In a case, three things stay apart: the classifier's rating, Laya's advice (a proposal) and the policy decision.
A person's signature is a fourth part, and it never rewrites what policy decided. Decision History is a
convenience copy of the decisions. Only the audit chain can show that records were not changed. The times in
Reports are set by the simulation and say nothing about a real service.

### Search, help and notifications

- **Search** (the Search button, or Ctrl+K, or Cmd+K on a Mac) looks through the pages, and the incidents and
  units that the page already holds, and, from two characters on, through stored decisions and audit records on
  the server. Arrow keys move
  through the results, Enter opens one, Escape closes the window.
- **Help** (header) opens a short guide for the page in view: what to do, and what the page cannot tell you.
- **Notifications** (the bell) list what needs a look: cases at critical priority, cases that wait for a person,
  units that were sent, units that cannot move or are offline, a lost backend, a failed audit write, a failed Laya answer, feeds that
  failed their last polls, and the newest signed decisions and closed incidents of this run. Every item is worked
  out from the data the page already holds, so it is gone when it stops being true. Which items you have read is
  kept in the browser, for each person when sign-in is on, and removed when that person signs out.
- **Account** (header) shows who is signed in, the role, what the role may and may not do, and **Sign out**. With
  sign-in off it says "Open demo".
- On the Presenter these four are in the sidebar, because that page has no header.

---

## How to run an incident lifecycle

1. **Start the simulation** — press **Simulation Paused · Start** in the header. With mock feeds this starts the clock and
   simulated travel, so units drive, and a case closes by itself when its response ends. Press **Simulation Active** to
   pause. A paused session takes no new report. Travel stays on until a reset. To start a new session with
   chosen seeds, use Settings → Start Simulation (or `POST /api/simulation/start` with
   `{session_seed, scenario_seed}`). Note: `start()` **resets** state, and resume keeps the session. The API's
   start and resume do not turn travel on; the dashboard does that with `POST /api/simulation/execution`.
2. **Report an incident** — City Operations → **Report incident**. Severity is a hint; the ML
   triad + guardrail compute the real priority. "Add a second report that disagrees"
   exercises correlation; contradictory reports route to human review instead of
   auto-deciding. You can choose the place on the map; without one the backend uses a
   point near the centre of the zone, and the record does not say so.
3. **Watch the decision** — the case panel shows what is happening and what the case
   waits for, then ten steps in seven stages, from the report (1) to the outcome (7). Open a step to see priority, assigned units,
   Laya's advice, the policy checks, and (under "Full technical record", via the decision detail) full
   **lineage**: which evidence terms and clauses drove the outcome.
4. **Sign the decision if a person must** — a case that policy held shows **Approve and send a unit**,
   **Reject and close**, **Ask for more verification** and **Change decision**. The server classifies
   your override:
   - `LOW` — just operator + reason required.
   - `HIGH` — you must acknowledge impact (`impact_ack`) and cite a context code.
   - `BREAK_GLASS` (e.g. raising a life-safety priority) — explicit
     `break_glass` flag required.
   The dialog is a modal window: the page behind it is inert, Tab stays inside it, and Escape closes it (not while
   the signature is being sent). A click outside does not close it, so a typed reason is not lost by a slip. It shows the impact preview (`POST /api/overrides/impact`) — it is a dry
   run that never mutates anything and tells you which tier you will hit. It calls the audit log append-only: a later
   change to a record would be detected. A case with a unit
   on its way shows **Close incident** instead, which closes it and frees its units.
5. **Verify the trail** — Trust & Audit → Audit chain, or `GET /api/audit?limit=50`
   (newest-first). Entries are append-only and hash-chained. Decision History lists
   the same decisions with their timeline.

Fault paths worth demoing: Settings → **Test the safety checks** (for example missing fields, conflicting
reports, or notes that try to instruct the AI) produces `REJECTED_INPUT` or
`HOLD_FOR_HUMAN` decisions with the reason on the record — not a crash.

---

## How to use the policy sandbox

Settings → **Policy position** shows the active position: **Response Time** (default),
**Equity**, or **Eco** (`RESPONSE_TIME`, `EQUITY` and `ECO` in the API). Only roles with the `policy` permission can change it.

- Switch in the dashboard (Settings → Policy position) or `POST /api/policy/position`.
- New decisions follow the new weights immediately.
- Tick **Also change open incidents** to decide all *open* incidents again under the new position
  (units are released and reassigned; resolved incidents stay untouched).
- The switch writes a `POLICY_POSITION_SWITCHED` audit entry and persists across
  simulation start/reset — only another explicit switch changes it.

Watch `R-EQUITY-UNSERVED-01` or `R-ECO-ELECTRIC-FIRST-01` appear in matched rules
to see which objective won.

---

## How to run a What-If (API only)

The dashboard has no What-If page. The routes remain, and a What-If run is never stored in Decision History:

```bash
POST /api/what-if/run   {"scenario": "remove_one_ambulance" | "second_emergency"}   # "close_road" is accepted but reserved (no-op); the UI hides it
GET  /api/what-if/{sandbox_id}/result
```

Results always carry `dry_run=true, audit_written=false, live_state_mutated=false`.
A sandbox runs on an isolated copy: RNG states, resource pool, and counters are
snapshotted and restored, so residue in the live system is zero.

---

## How to switch between the simulated cases and the real feeds

The buttons are at the top of the **Dashboard**, on a computer and on a phone:

| Button | What the page shows |
|---|---|
| **Simulated cases** | The simulated city: its numbers, the cases that need attention and the recent activity. The page starts here |
| **Real feeds** | Live data for Peshawar from six public sources |

| Source | What it gives | Provider |
|---|---|---|
| Weather | Temperature, wind and rain now | Open-Meteo |
| Air quality | US index, PM2.5 and PM10 now | Open-Meteo, data from CAMS ENSEMBLE |
| River flow forecast | Today and the next two days, in one 5 km model cell near Peshawar | Open-Meteo, data from GloFAS |
| Earthquakes | Magnitude 4 or more near Peshawar in the last day | USGS |
| Disaster alerts | Current orange and red flood and earthquake alerts within 300 km | GDACS |
| Natural events | Open events in the region | NASA EONET |

The feeds are for information only. A feed never creates a case, never changes a decision and never moves a unit, and the
simulation goes on while you look at them. The button changes only your own view, not what other people see. Weather, air quality and river flow come
from models. They are not measurements. "None now" is a normal answer: the source was asked, and nothing is near.
If a source does not answer, or was not asked for ten minutes, its card says "Not available now" and shows no old value.

The server asks the sources every five minutes, and each card shows the time of its last check. The public demo has this switched on.
For a local run, start the server with `JEVCITY_CONTEXT_FEEDS=1`. Without this setting the buttons are not there and
the server asks no public source.

---

## How to switch between simulated answers and the real Laya model

Press **AI Capabilities** in the header. The two buttons under "AI recommendations" choose who answers for
the **next** cases, for everybody who uses this server:

| Button | What answers |
|---|---|
| **Simulated answers** | Fixed test answers. No model runs |
| **Real Laya model** | The model itself: on AWS for the public demo, on this computer for a local run |

The public demo starts with the real model, and an answer from AWS takes about 3 seconds. You need the
`simulate` permission. After a quiet time the switch to the real model can take up to a minute. If the model
does not start, nothing changes and the page says so. Cases that already have a decision keep it. In both modes the
policy rules decide, and every decision record names what answered (`laya.device`: `simulated`,
`aws-lambda-cpu` or `mps`). If the real model fails during a case, the policy rules decide
without it: a safe report still gets a unit, and a report that a rule stops still waits for a person. The decision record says that Laya did not answer.

---

## How to attach vision evidence

1. Open an incident in City Operations → "Full technical record" → **Attach evidence**, and upload an image
   (PNG/JPEG/WebP, ≤ 5 MB, validated by magic bytes). It needs the `report` permission.
2. The extractor returns structured `VisionFacts` (smoke, vehicles, injuries…)
   and a `severity_mismatch_vision` soft flag when the photo disagrees with the
   reported severity.
3. Facts attach to the incident as evidence — `VISION_ATTACHED` audit entry,
   sim-clock timestamped, under the name of the signed-in person (else `system`), with the image hash in the reason. The guardrail does not change; evidence informs the
   human, it does not decide.

Runtime modes (Settings → AI models → Image analysis, or `POST /api/vision/mode`):

| Mode | Behavior |
|---|---|
| `mock` (default) | Deterministic synthetic facts; zero dependencies |
| `cache` | Recorded real extractions, replayed |
| `live` | Local MLX VLM — needs `uv sync --extra vision`; fails closed (status `unavailable`) when the runtime is absent |

---

## How to verify the audit trail

- **UI:** Trust & Audit → **Audit chain** — newest-first list with actor, action, target and hash, and a
  search box. For a role with the `verify` permission, the page checks the whole chain when it opens; for a role
  without it (the Operator) the server does not check, and the page says "Not checked". **Verify all records** checks it again, and
  **Test with an edited copy** changes one record in a copy in memory and shows that the check finds it; the
  stored records are not changed. Both buttons need the `verify` permission when sign-in is on, and a role without it gets no
  result of the check: the page says "Not checked". The page checks again when new records arrive or when the backend is
  back after it could not be reached. A valid chain
  shows that records were not changed after they were written. It does not show that a decision was right. If
  the page shows "Records missing", the newest record that the history saw is no longer in the audit file: records
  were removed from the end, or the file was replaced. The hash check alone cannot show that.
- **API:** `GET /api/audit/verify` recomputes the full SHA-256 chain now and
  returns `{ok, entry_count, broken_at}`. `ok: true` means every entry's
  `entry_hash` matches its contents and its predecessor.
- **Invariant:** no endpoint can update or delete audit rows; the log is
  INSERT-only. If a write ever fails, the API stays up, raises
  `audit_write_failed` in `/api/state`, and the dashboard shows the
  AUDIT WRITE FAILED banner.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Banner `BACKEND UNREACHABLE: The figures below are the last ones received. Check that the JevCity backend is running.` | API process died or port changed | Restart `uvicorn … --port 8200`; dashboard auto-reconnects on the next poll and the banner clears |
| Stale numbers after backend restart | Sim session reset server-side | Press **Refresh Data** (Settings) or the refresh button in the header, or reload; polling also self-heals within 1.5 s |
| Nobody can sign in, or the sign-in page says the name or password is not right | Sign-in is on and no account exists, or a wrong name or password | Make an account with the command (see "Sign-in and roles"). After five wrong tries the page waits |
| A button is switched off with a reason beside it | The signed-in role lacks the permission | Sign in as a role that has it, or ask the person who runs the server |
| `403` "cross-site request refused" behind a proxy | The proxy changed the `Host` header. With sign-in on, this matters when the browser sent no `Sec-Fetch-Site` header; with sign-in off and no token, the `Origin` of every write must equal `Host` (or be the Vite dev server on port 5173) | Pass `Host` on unchanged (see `PRODUCT_UI.md`, "Deployment") |
| Decision History or a record answers "The history is behind" (503) | The history file could not be written or read | Check disk space and permissions of the history file (`JEVCITY_HISTORY_PATH`, or next to the audit file); the rows wait in memory and are written when it works again |
| AUDIT WRITE FAILED banner | Audit log write rejected (disk/permissions) | Fix the host issue, then trigger any write or `/api/simulation/reset`; banner clears on next successful append |
| `live` vision mode shows `unavailable` | MLX vision extras not installed | `uv sync --extra vision`; mode hot-swaps, no restart needed |
| `live` Laya mode slow or fallback | Checkpoint unavailable / timeout / invalid output | Expected fail-closed path: decision proceeds via policy with `laya_fallback_used` recorded — see [`LAYA_FAILURE_MODES.md`](LAYA_FAILURE_MODES.md) |
| Dashboard tab in background | Polling auto-pauses when tab is hidden | Return to the tab — it refetches immediately and resumes polling |

---

## Current status

Every row below is reproducible from a checked-in artifact — commands in the
[Contributor appendix](#contributor-appendix).

| Dimension | Status (December 2026) |
|---|---|
| **Scope** | Phases 0–7 complete: pipeline, eval runner, serving, JevCity vertical slice, Command Center dashboard, demo runbook |
| **Tests** | model-free suite (`uv run pytest`, ~12 s) + a small model tier (live-checkpoint and vision smokes, `-m model`); run it for the current count |
| **API** | **43 routes** on port 8200 — each one and its permission: `ROUTES` in `jevcity/api/access.py` |
| **QA** | 4 black-box/browser loops + deeper pass (ECO switch, live-vision fail-closed, upload idempotency) — all clean; findings F-B1…F-B13 closed ([`QA.md`](QA.md)) |
| **Delivery** | PRs **#18–28** merged: backlog cleared, user-journey + deeper QA passes, suite/polling optimizations (parallel test waves, combined `GET /api/dashboard` poll bundle, latest-decision index, hidden-tab pause) |
| **Decision latency** | median 244 ms per Laya decision with JevCity's checkpoint (held-out evaluation, [`LAYA_MODEL_CARD.md`](LAYA_MODEL_CARD.md)). The 61.6–93.6 ms in `benchmarks/results/*.json` belong to the ticket model of the base platform |
| **Dashboard polling** | 1 request per 1.5 s (`GET /api/dashboard` bundle); pauses while the tab is hidden |
| **Determinism** | Seeds 42/7, sim-clock epoch `2026-09-27T10:00Z`, no host wall-clock anywhere in scoring paths |
| **Honest gates** | The pinned Laya checkpoint fails the accuracy/ECE gate, and the gate was not moved ([ERRATA C4](ERRATA.md)). The fine-tuned version on AWS passes it; what that shows and does not show is in [`LAYA_MODEL_CARD.md`](LAYA_MODEL_CARD.md) |
| **Runtime footprint** | In a local run the ML triad, Laya (mlx), audit and API all run on this computer. In the public demo the API runs on AWS Lightsail, Laya on AWS Lambda and the pages come from Vercel. In mock mode the server reads no public feed, unless `JEVCITY_CONTEXT_FEEDS=1` is set, as in the public demo; live mode always reads them. The browser asks one other host: OpenStreetMap's tile servers, for the 2D map (they see the visitor's address and the area viewed). Fonts are served by the app (`dashboard/public/fonts`). The dashboard's scripts and styles are about 575 KB gzipped in all chunks (`vite build`, 26 December 2026) |

Known limitations (all documented, none silent): Laya confidence is uncalibrated
until fixture-measured; `live` modes need optional extras; the plan document's
`laya-serve` sidecar claims are unverified and unused ([`ERRATA.md`](ERRATA.md)).

---

## Contributor appendix

```bash
uv run pytest -q                 # model-free tests (model-tier deselected)
uv run pytest -q -m model        # 6 model-tier tests (downloads/checkpoints)
uv run python -m jevcity.schemas.export   # regenerate schemas/*.json after contract changes
cd dashboard && pnpm lint && pnpm build   # oxlint + production build
uv run python -m ruff check jevcity/ tests/
```

- Contracts: `jevcity/schemas/` (Pydantic, additive-only, `extra="forbid"`) +
  exported JSON Schema in `schemas/*.json` (byte-compared in CI freshness test).
- Route surface is frozen by `FROZEN_ROUTES`; additive endpoints get an explicit
  ledger entry + test.
- Architecture decisions live in [`ARCHITECTURE.md`](ARCHITECTURE.md); plan-vs-
  repo conflicts are resolved in [`ERRATA.md`](ERRATA.md); the guardrail's 16
  invariants in [`GUARDRAIL.md`](GUARDRAIL.md).
- PRs need green CI (ruff + model-free suite) before merge.

## Related documents

| Doc | For |
|---|---|
| [`DEMO_RUNBOOK.md`](DEMO_RUNBOOK.md) / [`DEMO_BEATS.md`](DEMO_BEATS.md) | Rehearsed demo script, exact clicks, pass criteria |
| [`API.md`](API.md) | Full endpoint reference with request/response shapes |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Pipeline internals, module map |
| [`QA.md`](QA.md) | Test-loop findings, known limitations history |
| [`ERRATA.md`](ERRATA.md) | Plan-document claims vs measured reality |
| [`GUARDRAIL.md`](GUARDRAIL.md) | The 16 invariants and override friction rules |
| [`../../README.md`](../../README.md) | Platform-level (ADIP) overview, eval harness, triage stack |
