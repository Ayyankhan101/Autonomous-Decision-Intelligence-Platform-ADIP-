# Presentation Mode Design

## Goal

Give a professor a calm, understandable walkthrough of one real JevCity incident from detection through its recorded outcome. Keep the existing Command Center and its operational tools available without placing those controls in the presentation surface.

## Audience and visual direction

- Audience: a professor seeing the system during a short project presentation.
- Density: low. One incident, one active stage, one concise explanation at a time.
- Visual language: retain JevCity's dark navy and cyan identity, with neutral surfaces and clear status colors already used by the application.
- Motion: restrained transitions between stages and a moving progress indicator. Honor `prefers-reduced-motion`; no continuous decorative animation.

## Route and layout

- Add a dedicated `/presentation` route; keep `/` as the landing page and `/dashboard` as the operations dashboard.
- The screen has a small header with JevCity identity, backend connection state, incident selector, and a link back to the Command Center.
- A compact six-step timeline shows: **Incident detected → Data validated → AI recommendation → Policy decision → Human review / response → Audit record**.
- The main panel explains only the selected stage, using live fields for the selected incident and its latest decision. Previous and Next controls let the presenter set the pace. Mark the final stage clearly; do not loop automatically.
- Use a stable idle state when no incident is available and an honest offline state when the API cannot be reached.
- Presentation Mode is read-only. It does not expose reset, injection, policy changes, override actions, or other operational controls.

## Data and stage mapping

- Reuse `useDashboardData` and current decision-selection helpers; do not add backend routes or duplicate API polling.
- Initialize the selected incident from the hook's current selection and let the presenter choose another live incident.
- Show only values present in the current API payload. Use explicit "Not available" copy for a missing optional datum; never fabricate a recommendation or outcome.
- Derive validation, recommendation, decision, override/response, and audit content from the selected incident, latest decision, and related audit entries. Distinguish AI advice from the deterministic policy result.
- Stage navigation is a presentation aid, not a claim that each backend action occurred in time order for every incident. If evidence for a stage is absent, label it as pending or not recorded.

## Accessibility and behavior

- Use semantic buttons with visible focus states and keyboard operation.
- Identify the active step with text and `aria-current`; do not rely on color alone.
- Keep transitions short and disable/reduce them for reduced-motion preferences.
- Keep text concise and readable at typical classroom projector sizes; support narrow viewports by stacking the timeline above the detail panel.

## Validation

- Verify `/presentation`, `/dashboard`, and `/` each render their intended surface from the built backend.
- Exercise selection of another incident, Previous/Next boundaries, pending and unavailable evidence, offline messaging, and reduced-motion behavior.
- Run dashboard build, lint, unit tests, and the browser functional suite; keep the existing operational flows passing.

## Scope boundaries

- No changes to backend decision behavior, schemas, or audit semantics.
- No automatic simulation mutation, reset, incident injection, override, or continuous autoplay in Presentation Mode.
- No redesign of the operational Command Center as part of this slice.
