# Product interface plan

The project owner approved a product mockup on 2026-12-24 and asked for its integration into the
dashboard. The What-if page was dropped at the same time. The work was built on the branch `feat/product-ui` and merged into `main`.

This replaces the 2026-12-21 rule "no layout restyle" in [FRONTEND_RESUME.md](FRONTEND_RESUME.md).
The data and honesty rules in [FOCUSED_DEMO_SCOPE.md](FOCUSED_DEMO_SCOPE.md) still apply.

## Pages

| Page | Question it answers |
|---|---|
| Dashboard | What is happening across the city right now? |
| City Operations | What is happening at each place, and what needs to be done? |
| 3D City View | Where are incidents and units in the city? |
| Presenter | How does one report become a decision and a response? |
| Decision History | What was decided, by whom, and how did it end? |
| Trust & Audit | Can each decision be explained and checked? |
| Settings | How are the policy, the simulation and the AI models set up? |

`?view=<page>` opens a page. The older `?mode=presenter` and `?mode=operations` links still work.

Some pages have tabs. Decision History has Decisions and Reports. Trust & Audit has Overview, Decision trace,
Policy checks, Fairness and Audit chain. `?tab=` names a tab, `?record=<uid>` opens one stored decision, and
`?case=<incident id>` opens the newest stored record of that incident in the current run. Search (Ctrl+K, or
Cmd+K on a Mac), Help for the page in view, the notification bell and the account menu are in the header. The
Presenter has no header, so they are in its sidebar. The sidebar is a rail of icons. Under the pointer or the keyboard
focus it opens over the page without moving it, and **Pin sidebar open** gives it its own room. On a phone it is a
drawer that Escape closes.

## Rules for every page

- The classifier output, Laya's advice and the policy decision are three separate things. Show them separately.
- Each recommendation says what, why, what it is based on, what else was possible, its limits, and if a
  person must approve it. A score never appears without its meaning.
- Say when data is simulated or a model runs in mock mode. Unit positions are never GPS.
- The status of an engine belongs to the mode that is selected now. After a switch, the page says that the mode has not
  answered yet, and never shows the status of the earlier mode.
- Call the audit log append-only, and say that a later change to a record would be detected. Never call it immutable.
- A role that may not verify the audit chain gets no result of the check. The page says "Not checked", never
  "Verified" or "Broken".
- Where feed data is shown, credit its source with a link: Open-Meteo (CC BY 4.0) for weather, air quality and river
  flow, with CAMS ENSEMBLE for air quality and GloFAS for river flow; USGS, GDACS and NASA EONET; the GDELT Project
  for news leads.
- Real feed data and simulated cases never share a view. The Dashboard has a switch between them, and the real view says
  that it is for information only, which values come from a model, and when each source was last checked.
- A form or a record that a person opened stays on its incident. If that incident closes, or a newer
  decision replaces the one on screen, the form says so and cannot be signed.
- Colour never carries a meaning alone. Red is critical, amber waits for a person, green is ready or
  complete, blue and cyan are active, grey is inactive.
- A page works at 1366x768 without sideways scroll, and its main action is visible.
- A control that the signed-in role may not use stays visible and is switched off, with the reason next to it.
  The server refuses the request as well.

## Phases

| Phase | Content | State |
|---|---|---|
| 1 | New navigation, Dashboard, City Operations with the case panel, Settings | Built |
| 2 | Explainable AI workflow: ten steps in seven stages for each case, every report with the differing facts marked, which report the models read | Built |
| 3 | Presenter: two simulated scenarios told step by step on the real decision engine, with a large 3D or 2D map | Built |
| 4 | Resource comparison and policy: a table of the units compared for a decision, and the eight policy checks of a case | Built |
| 5 | 3D city: a daytime scene with vehicles that drive on the roads, incident pins and one View panel | Built |
| 6 | What-if | Dropped by the owner |
| 7 | Decision History: the stored decisions with filters, one record page for each, and export as CSV or JSON | Built |
| 8 | Trust & Audit: what protects a decision, a trace of one decision, policy check counts, fairness counts, and the audit chain with a test on an edited copy | Built |
| 9 | Analytics: the Reports tab of Decision History, with counts and simulated times | Built |
| 10 | Accounts, permissions, notifications: sign-in (off by default), five roles, the bell, search and help | Built |
| 11 | More backend integration: a history store and ten more routes (see [API.md](API.md)) | Built |
| 12 | Security and performance: a permission for every route, a sign-in throttle, and a request limit of 180 a minute | Built |
| 13 | Testing and deployment: backend and browser tests for the new parts, and the notes under "Deployment" | Built. The scripts that CI does not run are listed in `dashboard/e2e/README.md` |

The backend's what-if endpoint stays, but no page uses it.

## Dropped from the roadmap

- **What-if page.** Decided by the project owner on 2026-12-24. The route `POST /api/what-if/run` stays.
- **A chart of policy time against the time a person waits.** The history holds simulated times only, set by the
  simulation clock, so a chart of the two would look like a measurement and would not be one.
- **A fairness verdict between zones.** Station places and speeds are simulated, so a gap between zones says nothing
  about a real service. The Fairness tab shows counts, and says "Not enough data" for a zone with fewer than 30 cases
  in which a unit arrived. It gives no verdict and no percentage.
- **The Presenter stories "Competing emergencies" and "Resource scarcity".** The plan asks for scenarios A and B only.
  "Resource scarcity" was a What-if run on a copy of the pool, so it went with the What-if page. "Competing
  emergencies" is not built. The engine can show it (the `CONTENTION_ESCALATION` state, and Settings can inject a
  second emergency), so it can be added later. This was a choice made while building, not a request of the owner.

## The ten steps of a case

The case panel in City Operations shows each case as ten steps in seven stages. In `dashboard/src/lib/stages.ts`,
`STAGE_ORDER` is the only place that sets the order of the steps, and `STAGE_GROUPS` is the only place that groups them.
The case panel, the timeline and the counter of the Presenter all read these two lists.

| Stage | Steps |
|---|---|
| 1 Report | 1 Report received |
| 2 Verification | 2.1 Input checks, 2.2 Reports compared |
| 3 Analysis | 3 AI assessment |
| 4 Decision | 4.1 Policy rules, 4.2 Human review or automatic approval |
| 5 Dispatch | 5.1 Units compared, 5.2 Departure |
| 6 Travel | 6 Travel and response |
| 7 Resolution | 7 Outcome |

- The order follows the backend. The policy rules run first, and a hold stops the case before any unit is
  compared. Units are compared only after an approval.
- Each step has a status word, a sentence and its recorded time. A step that has evidence or a warning opens.
  A step without a recorded time shows none.
- One decision is one record with one time, so several steps can share a time. The panel says which.
- A signed override never replaces the policy step. Policy keeps its own words, and the person is step 4.2.
- The reports and the results of their checks come from `GET /api/incidents/{id}`. The page asks for them when
  a case opens, gets a report or gets a decision. After a failure it does not retry by itself: a person clicks
  "Try again".

## The Presenter

`dashboard/src/lib/presenter.ts` holds the story logic. `dashboard/src/components/Presenter.tsx` shows it. The page tells
the ten steps above, one at a time. The timeline shows the seven stages, and the counter names the stage and its part,
for example "Stage 4 of 7: Decision, part 2 of 2".

| Scenario | Report | Usual result with the default seed |
|---|---|---|
| A: Verified emergency | One severe fire in the north zone, at a point on a road | Policy approves, and one fire truck drives there |
| B: Reports disagree | One moderate accident in the centre, and a second report that does not match | Policy holds the dispatch until a person signs |

- Both scenarios send real reports to the backend. The page never sets a result, so it shows what the engine decided.
- A scenario starts a new session. The page asks first if that removes incidents that are not part of its own story.
- "Follow an incident of this session" tells the same steps for any other incident.
- The backend decides at once. The steps explain a decision that is already recorded, and the page says so. A step
  that has not happened yet cannot be opened.
- The page stops the simulation clock while it explains the decision, so the unit does not leave before its step.
  It only controls the clock of a session that it started. If another screen changes the clock, the page says so and
  leaves the clock alone until someone presses Play. Leaving the page starts a held clock again. **Reset** empties the
  session and leaves its clock stopped, like the reset in Settings.
- In the timeline, a check mark means that the stage happened. A stage that the case went past without it has a line and
  says so, for example "No unit sent", "Not shown" or "Report not used".
- After the end, opening an earlier step does not start the story again. Press Play for that.
- A line under the map says what the step on screen does there. While a unit drives, it also shows the simulated time and
  the distance that are left. These come from the same data as the vehicle on the map.
- The camera follows the story. After a person moves the 3D city to another place, it stays there through every step, and
  **Follow the story** gives it back. Turning and zooming do not stop the story: the next step keeps the direction and sets
  its own distance.
- The story stops at a step that needs a person, and goes on after the signature. A case on hold never has a vehicle.
- Playing starts by itself, except for a person who asked for reduced motion. The camera then also moves without a flight.
- Keys: Space plays or pauses. The left and right arrows, Page Up and Page Down change the step.
- Two older stories, "Competing emergencies" and "Resource scarcity", are gone. The roadmap asks for A and B only
  (see "Dropped from the roadmap").

## Known limits

- In live mode the Presenter cannot move vehicles and does not touch the clock. A scenario then only adds its reports.
  A paused session accepts no reports, so the page asks for the clock to be resumed in Settings.
- If the browser is closed by force while the Presenter holds the clock, the simulation can stay paused. Click
  **Simulation Paused · Start** in the header of another page to start it again. That button needs the `simulate` permission.
- A report without a point on the map gets a place near the centre of its zone, and the record does not say
  if a person chose the place. A simulated unit drives to the nearest point on a road that its station can reach, at
  most 350 m from the place. If there is none, the unit stays "assigned but cannot move". In a check of all 20
  combinations of zone and incident type on 2026-12-26, every unit had a route. Before the road data was completed on
  that day, 16 of the 20 had none.
- The record of a decision does not say if Laya ran in mock mode or live. The case panel and the Presenter can only
  show the mode that is set now, and they say so. The history store keeps the mode in force when it stored each
  record, and the record page of Decision History uses that.
- A report that could not be read has no usable type, place or time. The backend fills its incident with a
  fixed type, zone and time. The Dashboard, City Operations, the Presenter, Decision History, Trust & Audit and search
  call it an "unreadable report" and show no type or zone. The 2D map and the 3D scene have no marker for it.
  Two places still show the stored values: the "Full technical record" in the case panel, and the City tools cards
  of the 3D view (the inspector, the minimap counts and the resource list).
- A refused report, and a case where the severity model failed, have no decided priority: the backend stores
  `LOW` as a filler. The pages show "Priority not set" (a grey badge) and not a Low badge. A signature that changes the
  priority gives the case a priority again.
- On a computer without a graphics chip (the browser draws 3D in software), the Presenter opens on the 2D map, and
  the 3D city starts at low quality unless a person chose a quality. If it is still slow, decorative motion is drawn
  once a second and the camera jumps to a view and does not fly. Opening the 3D city there can take several seconds.
  The check reads the name of the graphics driver, and Chrome does not always report a software driver as slow.
- Sign-in is off unless `JEVCITY_LOGIN=1`. With it off, every action is allowed and the page says so. Accounts are
  made, changed and removed on the command line only.
- With sign-in on, the roles are enforced by the server. Two results follow from the permission table, and both
  are as built:
  - A scenario in the Presenter needs `simulate` and `report` together (it starts a session and sends a report).
    Only the Administrator and Manager roles have both. An Operator can report but cannot run a scenario. Every role
    can still follow an incident of the session.
  - A Reviewer has `decide` but not `resolve`. A Reviewer can still close a case: a reject (`DISMISS_INCIDENT`
    override) resolves the incident and releases its units, as the close route does.
  - "Place incident" on the map and "Attach evidence" need `report`. "Check the audit log" in Settings needs
    `verify`. A role without the permission sees the control switched off with the reason, except "Place incident",
    which is hidden.
- The sign-in throttle lives in the memory of one process. It counts failed tries (5 for one client and name, 20 for
  one client, in 5 minutes), so a restart clears it, two processes do not share it, and a burst from many client
  addresses is not stopped by the per-client count. The server admits 8 sign-ins at once and hashes 2 at a time, and it
  answers the rest with 503 ("busy", `Retry-After: 2`). During a guessing burst a real sign-in can therefore get
  503 for about a second (an estimate from those numbers, not a measured guarantee).
- The history file is a convenience copy. Only the audit chain can show that records were changed. Records
  that wait in memory (about a quarter of a second of work) are lost if the process dies. A run starts with each
  process and with each reset. Incident and decision ids normally continue across runs, but they can repeat (with an
  in-memory or replaced audit file, or a replayed recording), so the history keeps the run with each record. A
  decision made before the history file existed is not in it. An older history file is migrated when it is first
  opened, and a file from a newer version is not used.
- In a run with live feeds no feed makes incident reports yet, so every report is "Entered by a person" and the
  source "Live feed" never appears.
- The case panel names the report that the models read, but not every value. It leaves out the simulated
  weather and traffic level of that report, and the shares of the zone and the type in the past incidents.
- When a readable report joins a case that was rejected, the models run, but the case stays rejected.
- `GET /api/incidents/{id}` returns the written note and the map point of every report. The dashboard shows
  them. With sign-in off and `ADIP_API_TOKEN` unset anyone who can reach the backend can read them, so use invented
  notes in a demo.
- `route.mjs` was run against a stand-in router with fixed answers, not against a real OSRM server.

## What the backend does not provide

Each row is a gap that a page works around today. The page shows nothing in its place and does not guess.

| Missing | Input the backend needs | Output a page could then show | Owner |
|---|---|---|---|
| Distance for each compared unit | A distance next to the road time of every unit in `unit_review`, from the router or from the two positions | `estimated_distance_m` on `UnitAssessment` (`jevcity/schemas/decision.py`), and a Distance column in the table of units compared. Today the record keeps `estimated_travel_s` only, so the table shows no distance | Backend: allocation and the decision schema |
| Where a report's map point came from | Whether the report carried `lat` and `lon`, or the simulation filled in a point near the zone centre (`jevcity/simulation/event_gen.py`) | A field on the report location that says "given" or "estimated", so that a page can mark an estimated point. Today `Location` holds zone, `lat`, `lon` and road segment only, so a zone point looks like a real one | Backend: report intake and the event schema |
| Laya mode in the live decision record | The adapter mode at decision time, on `DecisionRecord` | The case panel and the Presenter could say which mode gave an answer. The history rows already carry `laya_mode` | Backend: engine and decision schema |
| A priority that nobody decided | A null priority for a rejected report, for a model failure that was held, and for a signature on such a case that sets no priority. `HistoryRow.priority` has no null and holds `LOW` as a filler there | A row that says "no priority". The pages show "Priority not set" and hide the filler, and the Reports counts leave those cases out, so their sum can be below the number of cases | Backend: history schema and recorder |
| Incident reports from live feeds | A poller that returns incident reports with `quality_hints.is_synthetic` false. Every poller returns advisories today | The source "Live feed" in Decision History | Backend: `jevcity/feeds` |

## Deployment

- Local use only. This is a simulation: units, positions, trips and travel times are simulated, and no report reaches
  a real emergency service. Nothing here says that it is ready for real emergencies.
- The browser asks one other host: OpenStreetMap's tile servers, for the 2D map (City Operations and the Presenter).
  They see the visitor's address and the area on the map. Fonts are served by the app (`dashboard/public/fonts`), so
  no font is fetched from another host. Settings says this.
- Serve it from one process on a trusted network. The audit file, the history file and the accounts file are SQLite
  files on that machine. The default accounts file is `jevcity/audit/accounts.db`, and
  `JEVCITY_ACCOUNTS_PATH` and `JEVCITY_HISTORY_PATH` move them. Sign-in is on only with `JEVCITY_LOGIN=1`.
- Behind a reverse proxy, three things matter, because the app reads them from the connection and the request:
  - The client address (`request.client.host`). It feeds the sign-in throttle and the request limit. If the app sees
    the proxy's address for everyone, all people share one count, and 20 failed sign-ins lock everybody out for up to
    five minutes. The app does not read `X-Forwarded-For` itself, but uvicorn does: by default it trusts that header
    (and `X-Forwarded-Proto`) on a connection that comes from `127.0.0.1` or `::1`, so a program on the same machine,
    or a same-host proxy that passes the header on unchanged, can choose its own address and get past the sign-in
    throttle and the request limit. Every start command in these documents therefore has `--no-proxy-headers`, and the
    address is the one of the connection. Behind a proxy that overwrites the header, start uvicorn with
    `--proxy-headers --forwarded-allow-ips <address of the proxy>` instead, and never with `*`.
  - The scheme (`request.url.scheme`). The session cookie is marked `Secure` only when the app sees `https`. With
    `--no-proxy-headers` the app never sees `https` from `X-Forwarded-Proto`; behind a proxy that ends TLS, use the
    options above for this too.
  - The `Host` header. Pass it on unchanged. With sign-in on, a browser that sends no `Sec-Fetch-Site` header is
    checked by comparing `Origin` with `Host`, and a write that fails the check gets 403. With sign-in off and no
    token, a write whose `Origin` is neither `Host` nor the Vite dev server (`http://localhost:5173` or
    `http://127.0.0.1:5173`), or that the browser marks `Sec-Fetch-Site: cross-site`, gets 403 too.
- With sign-in on, `/docs`, `/redoc` and `/openapi.json` are off.
