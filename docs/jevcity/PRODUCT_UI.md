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
| 2 | Explainable AI workflow | Partly built: the case panel already explains each decision |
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

## Known limits

- A report without a point on the map gets a place near the centre of its zone, and the record does not say
  if a person chose the place. The simulated road network often has no route to such a place: in a check of
  all 20 combinations of zone and incident type on 2026-12-24, 16 had none. The unit then stays "assigned
  but cannot move". The report dialog says so when simulated travel is on. A point on a road avoids it.
- A decision record does not say if Laya ran in mock mode or live. The case panel can only show the mode
  that is set now, and it says so. A field in the record would need a backend change.
- The input checks can accept a report with a warning, for example when it has a written note. The incident
  record then still says "valid", so the case panel shows only a failed check. The warning itself is only in
  `GET /api/incidents/{id}`.
- `route.mjs` was run against a stand-in router with fixed answers, not against a real OSRM server.
