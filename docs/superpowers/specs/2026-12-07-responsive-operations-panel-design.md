# Responsive Operations Panel Design

## Goal

Make JevCity easier to understand and operate across presentation and mobile/desktop use by reducing competing visual elements and eliminating the confirmed mobile overlay collision.

## Current evidence

- At a 390 px viewport, the map's lifecycle stepper, minimap, and resource roster are all positioned against the same bottom edge. Their measured rectangles overlap.
- Operations also places map tools, an inspector, KPI cards, map labels, lifecycle, roster, and minimap over the map at once. This weakens the map's visual hierarchy.
- The locally cached `aac6fef/laya-typed-decisions-mlx` checkpoint was evaluated offline against 84 synthetic JevCity fixtures. The repeat run measured 0.5674 accuracy and 0.3196 ECE, missing frozen gates of 0.70 and 0.15. It is advisory and should not be described as validated for real-city operations.
- Existing JevCity fixture records are synthetic and intended for evaluation. Any presentation simulation data must remain labeled synthetic and must not be added to the evaluation set or presented as real observations.

## Design

Keep the existing Presenter and Operations modes, but strengthen their typographic and information hierarchy. Presenter should read as a calm, guided incident story. Operations should emphasize the current map and selected incident while making secondary controls discoverable without obscuring the map.

On narrow screens, consolidate the lifecycle, roster, and minimap into one responsive details panel with clear section navigation. The panel should be reachable through a single control and should not cover the primary map interaction area when closed. On larger screens, retain the map-first layout while aligning related details into one consistent inspector region rather than distributing them among competing corners. Preserve existing data, actions, accessibility labels, and desktop workflows.

Use the existing design tokens where possible, increasing legibility and spacing for labels and controls. Avoid decorative motion; retain current meaningful transitions and respect reduced-motion preferences. No operational data, model behavior, model weights, thresholds, or model claims will be changed by this UI work.

## Data and model presentation

The dashboard's current service reports mock mode. Keep mock/synthetic provenance visible. Do not generate a new evaluation dataset: the existing 84-record task fixture set is available, and adding more synthetic rows would not remedy the measured model gate failures. Any later presentation-only scenario expansion must use a separate path and explicit synthetic labeling.

## Verification

- Reproduce the Operations view at 390 px and a desktop viewport; confirm map controls do not collide and the panel can be opened, navigated, and closed.
- Confirm Presenter and Operations both remain reachable and core selection/navigation interactions still work.
- Run the dashboard's existing build and relevant UI checks; record any unrelated warnings separately.
- Keep the model evaluation report and its failed gate result intact; do not rerun training or mutate the checkpoint.

## Scope boundary

This change is limited to responsive Operations information layout and associated type/spacing hierarchy needed for legibility. It does not redesign unrelated application pages, alter backend/API behavior, retrain LAYA, or merge changes into `main`.
