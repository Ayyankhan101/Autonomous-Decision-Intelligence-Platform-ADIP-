# JevCity focused incident-response demo scope

This is the scope for the next backend-first demo. The broader ADIP and JevCity
features remain in the repository, but they are outside this presentation. This
document governs demo work for both Claude and Codex until the user changes it.

## The one flow to show

1. Receive a current incident observation from an external API where a suitable
   source exists. Show its source, observation time, retrieval time, location, and
   whether an incident was inferred from that observation. A quiet feed is a valid
   state; do not invent an incident to make a live screen look busy.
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
   time subject to unit suitability and availability. This step is **pending**:
   the current backend allocates units but has no road-routing service. Do not
   draw a straight line or fabricated route and call it optimal.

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
advice, deterministic policy, and greedy resource allocation. Live feeds can
produce incident events, but they do not provide live unit availability. The
resource pool is simulated, and optimal road routing is not implemented. These
gaps are the next backend work; the frontend must show their status honestly.
