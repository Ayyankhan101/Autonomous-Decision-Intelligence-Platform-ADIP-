# Product interface plan

The project owner approved a product mockup on 2026-12-24 and asked for its integration into the
dashboard. The What-if page was dropped at the same time. The work is on the branch `feat/product-ui`,
which starts from `frontend` (PR #68) at `d82e169`.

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
| Settings | How do the policy, the clock and the engines behave? |

`?view=<page>` opens a page. The older `?mode=presenter` and `?mode=operations` links still work.

## Rules for every page

- The classifier output, Laya's advice and the policy decision are three separate things. Show them separately.
- Each recommendation says what, why, what it is based on, what else was possible, its limits, and if a
  person must approve it. A score never appears without its meaning.
- Say when data is simulated or a model runs in mock mode. Unit positions are never GPS.
- A form or a record that a person opened stays on its incident. If that incident closes, or a newer
  decision replaces the one on screen, the form says so and cannot be signed.
- Colour never carries a meaning alone. Red is critical, amber waits for a person, green is ready or
  complete, blue and cyan are active, grey is inactive.
- A page works at 1366x768 without sideways scroll, and its main action is visible.

## Phases

| Phase | Content | State |
|---|---|---|
| 1 | New navigation, Dashboard, City Operations with the case panel, Settings | Built |
| 2 | Explainable AI workflow: ten steps for each case, every report with the differing facts marked, which report the models read | Built |
| 3 | Presenter | Not started. The existing page is in the new navigation |
| 4 | Resource comparison and policy | Not started |
| 5 | 3D city | Not started. The existing scene is in the new navigation |
| 6 | What-if | Dropped by the owner |
| 7 | Decision History | Not started. The existing page is in the new navigation |
| 8 | Trust & Audit | Not started. The existing page is in the new navigation |
| 9 | Analytics | Not started |
| 10 | Accounts, permissions, notifications | Not started |
| 11 | More backend integration | Not started |
| 12 | Security and performance | Not started |
| 13 | Testing and deployment | Not started |

The backend's what-if endpoint stays, because the Presenter's comparison scenario uses it.

## The ten steps of a case

The case panel in City Operations shows each case as ten steps. `STAGE_ORDER` in `dashboard/src/lib/stages.ts`
is the only place that sets their order.

1. Report received
2. Input checks
3. Reports compared
4. AI assessment
5. Policy rules
6. Human review, or automatic approval
7. Units compared
8. Dispatch
9. Response
10. Outcome

- The order follows the backend. The policy rules run first, and a hold stops the case before any unit is
  compared. Units are compared only after an approval.
- Each step has a status word, a sentence and its recorded time. A step that has evidence or a warning opens.
  A step without a recorded time shows none.
- One decision is one record with one time, so several steps can share a time. The panel says which.
- A signed override never replaces the policy step. Policy keeps its own words, and the person is step 6.
- The reports and the results of their checks come from `GET /api/incidents/{id}`. The page asks for them when
  a case opens, gets a report or gets a decision. After a failure it does not retry by itself: a person clicks
  "Try again".

## Known limits

- A report without a point on the map gets a place near the centre of its zone, and the record does not say
  if a person chose the place. The simulated road network often has no route to such a place: in a check of
  all 20 combinations of zone and incident type on 2026-12-24, 16 had none. The unit then stays "assigned
  but cannot move". The report dialog says so when simulated travel is on. A point on a road avoids it.
- A decision record does not say if Laya ran in mock mode or live. The case panel can only show the mode
  that is set now, and it says so. A field in the record would need a backend change.
- A report that could not be read has no usable type, place or time. The backend fills its incident with a
  fixed type, zone and time. The Dashboard and City Operations never show those, and the 2D map has no marker for
  it. The 3D view, the Presenter, Decision History, Trust & Audit and the "Full technical record" still show them.
- The case panel names the report that the models read, but not every value. It leaves out the simulated
  weather and traffic level of that report, and the shares of the zone and the type in the past incidents.
- When a readable report joins a case that was rejected, the models run, but the case stays rejected.
- `GET /api/incidents/{id}` returns the written note and the map point of every report. The dashboard shows
  them. Without `ADIP_API_TOKEN` anyone who can reach the backend can read them, so use invented notes in a demo.
- `route.mjs` was run against a stand-in router with fixed answers, not against a real OSRM server.
