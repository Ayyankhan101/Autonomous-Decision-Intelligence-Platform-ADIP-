# JevCity Dashboard Design System

## 1. Product direction

Research operations dashboard for city incident response. Preserve the established navy/cyan identity and Manrope UI typography. Decision Flow is the teaching surface: one incident, one stage, one outcome. Operations remains available for controls and detailed investigation.

## 2. Tokens

Extracted from `src/index.css`, `src/theme/colors.ts`, and existing dashboard components.

### Color roles

| Token | Value | Use |
|---|---|---|
| canvas | `#080d19` | page background |
| surface | `#0d1525` | app header and primary surface |
| surface-raised | `#111b30` | nested content surface |
| border | `#24324a` | neutral separators |
| ink | `#f1f5f9` | primary copy |
| muted | `#94a3b8` | secondary copy |
| cyan | `#22d3ee` | active flow and link accent |
| blue | `#60a5fa` | detected/neutral process state |
| green | `#34d399` | completed/success state |
| amber | `#fbbf24` | pending/human review state |
| rose | `#fb7185` | rejected/critical state |
| violet | `#c084fc` | hold-for-human state |

### Typography and spacing

- UI/body: existing Manrope system stack (`--font-sans`). The font files are served by the app (`public/fonts`, `src/fonts.css`), never from another host.
- Numeric/technical labels: existing compact monospace role and tabular numerals.
- Base spacing unit: 4px; use multiples of 4px for new layout values.
- Existing body copy and section labels remain the source of typography scale; new headings use clear 1.25x-or-greater hierarchy.

## 3. Shared primitives and states

- **Application shell:** existing header/sidebar/main frame; sidebar labels remain accessible while visually collapsed.
- **Decision stepper:** semantic ordered list, current step is indicated by label and `aria-current`, completed/pending states use both text and color.
- **Stage panel:** one primary explanation plus one evidence visualization; neutral surface, one-pixel border.
- **Status chip:** connection and decision status; semantic text always accompanies color.
- **Stage controls:** Previous/Next buttons, disabled at boundaries, no automatic advancement.
- **Evidence detail:** optional disclosure from the active stage; defaults closed.

## 4. Layout and motion

**Layout:** Decision Flow - present sequential evidence with stable vertical rhythm -> [step-nav](https://github.com/changeroa/StyleGallery/blob/main/patterns/stacking/step-nav.md); compose it in a single-column flow with a contained stage-detail region; the document is the only vertical scroll owner; avoid parallel dashboard grids and nested scroll panes.

- At wide widths, keep the stepper horizontal and stage explanation beside its focused visual when space permits.
- At narrow widths, wrap/reflow the stepper and stack stage content; no horizontal page scroll.
- Animate active-stage changes with short opacity/transform transitions and a progress trace. Honor `prefers-reduced-motion` by removing nonessential transitions.
- Do not animate layout properties or use continuous ambient motion.

## 5. Screen brief: Decision Flow

- **Primary action:** advance to the next explanation stage.
- **Information priorities:** (1) current incident and its latest outcome, (2) where the selected stage sits in the decision process, (3) evidence supporting that stage.
- **Left out:** fleet summary tiles, full incident table, simulation controls, feed cards, configuration, multiple charts, and parallel inspector panels. These remain in Operations/Governance.
- **Required content:** selected incident ID/type/zone/severity; API connection and freshness; lifecycle stages; validation result; AI recommendation when present; deterministic policy outcome/reason; human review/response state; related audit evidence when present; honest empty/loading/error/offline states; route to Operations.
- **Data shape:** one selected incident with sequential evidence -> step-nav + one stage detail, not a table or grid.

### State table

| State | User sees | Next action | Requests | Must not show |
|---|---|---|---|---|
| Initial read pending | loading indicator and disabled navigation | wait | existing dashboard poll | empty counts or fabricated incident |
| Backend unavailable before data | connection error and retry affordance | retry/Operations | none until poll | live status or sample values |
| Backend unavailable after data | stale marker and last-known selected evidence | refresh/Operations | existing polling only | last-known data labeled live |
| No incidents | calm empty state explaining that the flow starts when an incident arrives | Operations | existing polling only | zero-valued fake flow |
| Incident selected, stage evidence absent | active step with “Pending” or “Not recorded” | previous/next or choose incident | none | infer successful action |
| Incident selected, stage evidence available | stage-specific facts, one focused graphic, current outcome context | previous/next, choose incident, inspect evidence | existing polling only | unrelated dashboards/widgets |
| First/last stage boundary | corresponding control disabled | move within sequence | none | wrap-around |
| Incident switch | evidence updates to selected incident and its latest decision | continue flow | existing poll data only | evidence from previously selected incident |
| Reduced motion | same state change without nonessential animation | same controls | none | motion-only status cues |

## 6. Validation

- Check `/dashboard` at 1440px and 390px, including long IDs and missing optional AI fields.
- Verify empty, loading, stale, disconnected, hold, rejection, approved, and override-active states.
- Verify step boundaries, incident switching, keyboard/focus access, and reduced motion.
- Keep existing Operations, City Operations, override, What-If, audit, and governance paths functional.

## 7. Visual direction comparison

Open `/dashboard?mockups=1` to compare nine live-data treatments without changing the default `/dashboard` theme:

- **Research Lab:** warm light surfaces, IBM Plex Sans/Mono, a grid-backed evidence field, and confidence bars.
- **Civic Operations:** deep navy, Source Sans 3, a vertical process rail, spatial evidence grid, and restrained active-state motion.
- **Editorial Briefing:** stone background, Source Serif 4 headlines, flat rules, and page-like stage transitions.
- **Signal Spine:** ink-dark canvas, cyan active-state glow, telemetry labels, and a short signal-like stage transition.
- **Civic Hologram:** midnight map grid, ice-blue route accent, lime active marker, and a spatial evidence surface.
- **Atlas Hologram:** deep cartographic field, topographic contours, cyan route, and amber incident emphasis.
- **Aurora Route:** blue-hour surfaces, violet-to-cyan progress route, and restrained atmospheric transitions.
- **Daylight Dispatch:** mist-toned map surface, high-legibility labels, jade route cues, and field-ready contrast.
- **Trust Graph:** cool light surfaces, connected-state accents, and a concise, evidence-forward hierarchy.

The mockup page opens on Civic Hologram, the selected direction for further review. All nine reuse the same incident, decision, and audit payloads. Their visible content and interactions stay the same so the user can review styling alone. The selected option is temporary; the main dashboard remains on its default theme until the user chooses a direction.

## 8. Presenter and Operations modes

- `/dashboard` opens in **Presenter** mode: a read-only, manually paced walkthrough of detection, validation, AI advice, policy, response, and audit evidence.
- The shared mode switch opens **Operations** without changing incident selection. Operations retains the existing queue, map, simulation controls, What-If, audit, and governance tools.
- Presenter labels simulated event time separately from data refresh time and identifies whether external feeds are live or mocked. Operations keeps engine health in System Status and presents only open incidents in its active queue.
- Weather, GDACS totals, and ReliefWeb advisories are labeled global feed context. The current API does not associate those payloads with individual incidents, so the interface must not present them as corroborating evidence for a selected incident.
- Stage navigation is read-only and does not trigger engine actions. Mode changes do not authorize backend operations; existing operator action handling remains in Operations.
