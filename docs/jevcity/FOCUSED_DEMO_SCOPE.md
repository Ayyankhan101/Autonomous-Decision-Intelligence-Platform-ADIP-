# JevCity focused incident-response demo scope

This is the scope for the next backend-first demo. The broader ADIP and JevCity
features remain in the repository, but they are outside this presentation. This
document governs demo work for both Claude and Codex until the user changes it.

The product interface follows its own plan since 2026-12-24, in
[PRODUCT_UI.md](PRODUCT_UI.md). The flow, the data rules and the contracts below
still apply to it.

## The one flow to show

1. Show current external observations (weather, earthquakes, regional alerts,
   news) as context-only advisories, each with its source, observation time,
   retrieval time and, where the source gives one, location. Decision (project
   owner, 2026-12-21): feeds never create incidents. `incident_inferred` is always
   false. An incident starts from an operator report; the operator may use an
   advisory as the basis of a report, and the record then says so. A quiet feed is
   a valid state; do not invent an incident to make a live screen look busy.
2. Put the incident on the map with its location and current status.
3. Run the severity classifier and show its output and confidence. Show Laya's
   advice separately from the classifier and the final deterministic policy
   decision; Laya is not the severity classifier.
4. Check the resource pool for available, suitable units. Show which units were
   considered, why a unit was selected or rejected, and any shortage. The
   current pool's availability is simulated; station coordinates are static.
5. Allocate units according to severity and policy. Show the allocation and its
   status, including cases where no safe allocation is possible.
6. Calculate and display a road route from an assigned unit to the incident.
   Define "optimal" against a measurable objective, initially estimated travel
   time subject to unit suitability and availability. Implemented (PR #75) when
   `JEVCITY_OSRM_URL` points at an OSRM router: free units are ranked by
   estimated road time, and `GET /api/incidents/{id}/routes/{resource_id}`
   returns the road geometry. Times are free-flow estimates without live
   traffic. The same ranking applies to a manual operator `ASSIGN_RESOURCES` (see
   "Manual assignment contract"). With no router configured or reachable the backend falls back to
   zone ranking, says why, and returns no route. Do not draw a straight line or
   fabricated route and call it optimal.

## Data and presentation rules

- Prefer external observations and real map/road data when available. Label each
  field as live observation, derived inference, static reference data, or
  simulation. Do not describe simulated unit availability as live GPS telemetry.
- A live feed's source and freshness must remain visible. Handle an unavailable,
  stale, or empty feed explicitly. Keep a clearly labeled simulation mode for
  development and reliable rehearsal; never silently mix it into a live view.
- Once the backend returns the full flow, animate transitions between these
  stages and put the actual values, timestamps, decisions, unit status, and route
  metrics in the animation. Motion should clarify the flow, allow inspection of
  each stage, and respect reduced-motion settings.
- Preserve the existing landing page. The frontend redesign follows backend
  contract and data-provenance work; the PR #68 mockup is exploratory, not proof
  that the full backend flow exists.

## Outside the focused demo

Do not present ticket triage, What-If, trust scoring/Sybil exercises, policy
position switching, override drills, vision evidence, evaluation dashboards, or
other bonus workflows as parts of this focused incident response. Their code
and internal dependencies remain intact. Keep any audit or guardrail behavior
needed by the focused flow even if it is not a main demo screen. The older
`DEMO_BEATS.md` describes the broader graded demo and does not expand this scope.

## Collaboration boundary

- The shared scope and backend contract live in this document. Both agents
  should read it before changing the focused flow or its demo.
- Use separate branches and worktrees for concurrent Claude and Codex edits.
  Do not edit another agent's worktree or reset its uncommitted changes.
- The PR #68 frontend mockup lives in the separate
  `/Users/mac/projects/ADIP-pr68-preview` checkout. Backend flow work should use
  another branch/worktree based on this repository's `main`, then integrate by
  reviewed commits or a PR after the backend contract is settled.
- Changes to the shared API/schema contract should be recorded here first, so
  frontend and backend work do not assume different meanings for the same data.

## Current backend status

The repo has feed polling, API endpoints, a severity model interface, Laya
advice, deterministic policy, greedy resource allocation, and optional OSRM road
routing. Live feeds are context-only advisories: they never become incidents
(see `USER_GUIDE.md`), so an incident starts from an operator report. Whether a
feed may infer an incident is an open decision for the project owner. The
resource pool is simulated: no free source of real unit GPS or availability
exists (Rescue 1122 has no public API), and routing times carry no live traffic.
The frontend must show these limits honestly.

## Incident resolution contract (added 2026-12-21)

A dispatched unit must come back. Contract for the backend and the frontend:

- `POST /api/incidents/{incident_id}/resolve` with `{operator_id, reason}`
  (both required, 422 if empty). It sets the incident lifecycle to `resolved`,
  releases the incident's assigned units to `available`, and writes an
  `INCIDENT_RESOLVED` audit entry before the change takes effect. If the audit
  write fails the response is 503 and nothing changes. 404 for an unknown
  incident, 409 for an incident that is already resolved.
- A `DISMISS_INCIDENT` override resolves the incident and releases its units in
  the same way, under the same audit-first rule. It writes one `OVERRIDE_APPLIED`
  audit entry that names the released units (the log is append-only, so a second
  entry could not be undone if it failed). The new decision record lists no
  assigned units; earlier decisions keep theirs as history, so a client must read
  unit `status`, not old decisions, to know which units are free.
- A resolved incident is closed: every override type on it returns 409, a
  bad-data injection that targets it returns 409, and What-If runs only consider
  open incidents (409 when there are none). The request fields `operator_id` and
  `reason` are trimmed and must not be blank after trimming (422).
- Resolved incidents no longer count as open, and their units can be dispatched
  to new incidents. `POST /api/simulation/reset` still restores the whole pool.
- Incident ids continue after a restart: the counter is seeded from the durable
  audit log, as decision ids already are. They also stay monotonic across
  `/api/simulation/start` and `/reset`, so a new report never reuses an id already
  in the audit log. (Replaying a recording writes that recording's own fixed
  `inc-0000N` ids by design.) A fresh in-memory audit starts at `inc-00001`. Clients and scripts must
  read `incident_id` from the response, not assume `inc-00001`.

## Manual assignment contract (added 2026-12-21)

When an operator uses `ASSIGN_RESOURCES` on a held incident:

- Unit types are checked for suitability to the incident type, using the same
  type table the automatic allocation uses. If Laya recommended a type that does
  not suit the incident (for example a traffic unit for a fire), the table's
  types are used instead, and the audit reason and unit review say that Laya's
  recommendation was replaced and why. Laya still proposes; the deterministic
  table decides. The automatic path applies the same check since 25 December
  2026; before that it dispatched Laya's type as it stood.
- Within each type, free units are ranked as the automatic path ranks them:
  estimated road time when a router is configured, otherwise zone then unit id,
  with the same fallbacks and the same "why picked or rejected" review. The
  lowest-unit-id shortcut is gone.
- If none of the chosen types has a free unit, nothing is assigned and the shortage
  is stated, naming the types tried. It does not widen to other types in the
  table (an ambulance alone is not a fire response).
- Ranking uses the policy position recorded on the decision being overridden, so
  the new record stays consistent with what it says.
- A rejected input (`REJECTED_INPUT`) gets no unit from a manual assignment.
- The read-only `/api/overrides/impact` preview for `ASSIGN_RESOURCES` follows the
  same plan: `projected.recommended_types` lists the types apply will use, the
  count is the free count of the first planned type that has a free unit, and the
  optional `projected.type_substitution` appears only when Laya's types were
  replaced.

## Service area contract (added 2026-12-21)

- A report is outside the service area when its coordinates are more than
  `JEVCITY_SERVICE_RADIUS_KM` (default 50) from the Peshawar service centre
  (34.0151, 71.5249), or more than 15 km from the centroid of the zone it names.
- The 15 km zone test binds first beyond about 25 km from the centre, so the radius
  setting can only tighten the area; it is not evaluated when an upstream model
  failure already gives `MODEL_DEGRADED`.
- An outside report is held for a human (`HOLD_FOR_HUMAN`) by a deterministic
  guardrail rule with its own rule id. It is held, not rejected, so a real
  emergency just outside the area still reaches a person. No unit is assigned
  automatically, and the reason states the distance.
- Reports without coordinates (zone-centroid placement in mock mode) are inside
  by construction. The rule applies in every mode. The frozen Laya gates and
  every other guardrail rule are unchanged.

## Live mode on free resources

Live means: key-free public feeds (Open-Meteo, USGS, GDACS, NASA EONET, GDELT),
a local OSRM router on OpenStreetMap data, and the local Laya model
(`JEVCITY_LAYA_MODE=live`). It does not change the guardrail: the frozen Laya
gates stay as they are, so live Laya holds incidents for a human, and an
operator `ASSIGN_RESOURCES` override then dispatches a unit and returns a route.

## Incident evidence contract (added 2026-12-25)

A person who must decide needs to read what each report says. `GET /api/incidents/{incident_id}`
therefore returns two more lists. The change only adds fields, and it only reads.

- `reports`: every report that the input checks accepted, oldest first. The first one is the report that
  the severity model, the traffic model and Laya read. The data-quality check compares all of them.
- `validations`: one check result for each received report, including the reports that were rejected. A
  rejected report has a result here and no entry in `reports`.
- `incident`, `validation` (the first check result) and `latest_decision` keep their meaning.
- `quality_hints` in a report marks test data for the simulation. A client must not show it. The check result
  has the finding `injected_data` for such a report, and a client can show that one.
- `notes` is free text from the reporter. It is untrusted. The text never reaches the models or Laya. The
  data-quality check only counts that a report has a note, as the finding `free_text_notes_present`.
