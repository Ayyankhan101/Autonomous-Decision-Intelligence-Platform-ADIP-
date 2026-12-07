# Flow-First Dashboard Design

## Goal

Make the main dashboard understandable at a glance during a professor-facing demonstration. The primary screen should explain what the system is doing and why, with live research data and a clear sequence. Dense operational controls and secondary evidence should be reachable without competing with that story.

## Proposed screen

```text
┌ JevCity   LIVE · updated 1s ago                  Decision Flow | Operations ┐
│ INCIDENT FLOW                                                             │
│  1 Detected ── 2 Validated ── 3 AI advice ── 4 Policy ── 5 Response ── 6 Audit │
│                                                                            │
│  ACTIVE INCIDENT                                  CURRENT OUTCOME           │
│  Road accident · East · Moderate                 HOLD FOR HUMAN             │
│  inc-00010 · received 10:00                      Why: [top policy reason]   │
│                                                    [Inspect evidence →]     │
│  [stage-specific short explanation and one small, meaningful visual]       │
│                                                                            │
│  ‹ Previous stage                         Next stage ›   3 of 6             │
└────────────────────────────────────────────────────────────────────────────┘
```

The example values above are layout placeholders only; the UI must render actual API values or honest empty/pending labels. The screen uses the existing JevCity navy/cyan palette, generous spacing, one active incident, and one prominent outcome. The full incident table, fleet inventory, feeds, engine settings, and detailed records move behind the Operations view or a focused "Inspect evidence" drill-down. Keep backend connection and timestamp visible.

## Flow and visualizations

- The main sequence is: **Detected → Validated → AI recommendation → Policy decision → Response / human review → Audit record**.
- A horizontal stepper highlights the active evidence stage. Previous/Next advances the explanation at the presenter's pace; it does not mutate backend state or assert that a missing backend event occurred.
- The active stage contains at most one concise explanation and one focused visualization. Examples: an incident location marker, validation status, AI-vs-policy comparison, response resource marker, or audit-chain status. Do not show all charts at once.
- Use short transitions on stage changes and an animated progress trace that pauses at the current step. Respect `prefers-reduced-motion`; do not use continuous motion or auto-advancing slides.
- Provide a clear path to the existing operations and governance screens without adding their controls to the flow canvas.

## Data and behavior

- Make the flow-first view the default Command Center dashboard; do not introduce a separate presentation-only data implementation.
- Add a default **Decision Flow** tab and rename the current dense Command Center tab **Operations**. Keep City Operations, What-If, Audit, and Governance as secondary destinations.
- `/dashboard` opens Decision Flow. Keep `/` as the landing page and let the dashboard nav switch to Operations without losing the selected live incident.
- Reuse the existing `useDashboardData`, incident/decision helpers, API client, and backend contracts.
- Select a live incident and its latest decision; allow switching incidents from a compact selector.
- Distinguish model advice from deterministic policy outcome. Show source data and policy reason when present. If evidence is missing, say "Pending" or "Not recorded" rather than inferring or fabricating it.
- The user can step through stages manually and open focused detail for the current incident. Existing simulation, override, feed, and audit functions remain available from the Operations/Governance area.
- Maintain honest loading, empty, stale, and disconnected states.

## Responsive and accessible behavior

- Use a two-column detail layout on wide screens and stack content on narrow screens; no overlapping panels or fixed-width cockpit columns.
- Use semantic navigation and buttons, visible focus, keyboard access, and `aria-current` for the active stage. Meaning must not depend on color alone.
- Keep text and stage controls readable from a classroom projector. Motion reduces under `prefers-reduced-motion`.

## Branch and review workflow

- Develop on local branch `develop` based on the existing `fix/pr64-dashboard-e2e` work, not on `main`.
- Provide selectable visual treatments on `/dashboard?mockups=1`, using the same live flow data. The page includes the original three directions (Research Lab, Civic Operations, Editorial Briefing), three futuristic directions (Signal Spine, Civic Hologram, Trust Graph), and three Civic Hologram variations (Atlas Hologram, Aurora Route, Daylight Dispatch) added on 2026-12-07. The selected preview is temporary; do not change the default dashboard theme until the user selects one.
- Open the mockup page on Civic Hologram, the user's preferred visual direction, while keeping `/dashboard` on the existing default theme.
- Show the working UI and report validation results for user review. Do not merge `develop` into `main` or push it without the user's later explicit confirmation.
- Keep `/` as the landing page and `/dashboard` as the flow-first dashboard. The Operations tab preserves the existing operator functions.
- Provide a Presenter / Operations mode switch backed by the same application state. Presenter is read-only and guided; Operations exposes the live queue, map, simulation controls, What-If, audit, and governance tools. The Operations queue defaults to unresolved incidents and the initial selection prefers the newest open incident.
- Label simulation time separately from wall-clock data freshness. Distinguish external `feed_mode` from simulation mode. Since current weather, GDACS, and ReliefWeb payloads are not incident-linked, disclose them as global feed context and keep them out of Presenter evidence.

## Validation

- Run build, lint, dashboard unit tests, relevant backend tests, and browser checks against the built app.
- Verify the flow with empty data, live data, held/rejected/approved outcomes, missing AI advice, and disconnected API states.
- Verify stage boundaries, incident switching, drill-down and return navigation, narrow viewport layout, and reduced-motion behavior.
- Confirm simulation and override controls still work in Operations and audit verification remains accessible.

## Scope boundaries

- No backend route, schema, or decision-policy changes.
- No automatic simulation mutations, overrides, or auto-advancing presentation.
- Do not remove the operational capabilities; reduce their prominence on the main dashboard and place them in clear secondary surfaces.
