# Guardrail — deterministic policy authority

Plan §3.3 (Policy Invariants), §5.8, Phase 6 guardrail documentation (signoff item 28).
Source of truth: `jevcity/decision_engine/guardrail/policy.py` + `confidence.py` +
`allocate.py`. **Laya proposes; policy decides** — the guardrail is the safety case,
not the model (`LAYA_MODEL_CARD.md` measured-below-gate).

## Invariants 1–16 (plan §3.3) → evidence

| # | Invariant (short) | Evidence |
|---|---|---|
| 1 | Hard invalid input cannot produce automated priority | `test_inv1_hard_invalid_never_auto_decides` |
| 2 | DQ anomaly cannot produce CRITICAL without human | `test_inv2_dq_anomaly_blocks_critical_auto` |
| 3 | Low confidence cannot auto-decide | `test_inv3_low_confidence_holds` |
| 4 | Model failure cannot auto-decide | `test_inv4_model_failure_degrades` (parametrized), `test_inv4_anomaly_failure_fails_closed` |
| 5 | CRITICAL needs ≥ 2 independent model signals | `test_inv5_single_signal_cannot_critical` / `…_two_signals_allow_critical` |
| 6 | What-If dry-run cannot write live decisions/audit | `test_what_if_never_writes_live_audit`, `test_what_if_never_mutates_live_state`, `test_dry_run_entries_rejected` |
| 7 | Override requires actor and reason | API `OverrideRequest` min_length=1 (422), `test_override_entry_records_actor_and_reason` |
| 8 | Audit entries cannot be updated/deleted via APIs | SQLite ABORT triggers, `test_update_blocked_by_trigger`, `test_delete_blocked_by_trigger` |
| 9 | Laya output cannot bypass deterministic validation | `test_inv9_laya_invalid_fails_closed`, normalize battery (`test_laya_schema_battery.py`) |
| 10 | Laya alone cannot force CRITICAL (structurally ineligible signal) | `test_inv10_laya_alone_cannot_force_critical`, `test_laya_not_counted_as_independent_signal` |
| 11 | Laya confidence thresholds must be recalibrated (not copied) | `CONFIDENCE_CALIBRATION.md`; gates frozen + measured-fail report (`test_eval_model.py`) |
| 12 | Malformed Laya output fails closed (error/timeout/missing/invalid choice/probability/overflow) | `test_inv12_laya_timeout_falls_back_to_policy`, `test_laya_schema_battery.py`, `test_resilience.py` |
| 13 | Option/token budget violations handled explicitly | option-budget checks in `_validate_distribution`, frozen question counts (`test_questions_schema_frozen`) |
| 14 | No score questions for MVP (choice/noul only) | `QUESTIONS` has no score type; `test_questions_schema_frozen` |
| 15 | What-If Laya runs never write live audit; isolated cache namespace | `test_what_if_uses_isolated_laya_cache`, `test_what_if_second_emergency_leaves_no_trace`, dry-run rejection |
| 16 | Incident text is untrusted; bounded copy only, never instructions | `test_notes_never_reach_state_or_render`, `test_adversarial_free_text_is_cleaned_and_bounded`, `test_adversarial_notes_flagged_not_followed` |

## Matched rules (18)

| Rule ID | Fires when |
|---|---|
| `R-INPUT-REJECT-01` | hard-invalid input (Inv 1) → `REJECTED_INPUT` |
| `R-MODEL-FAILURE-HOLD-01` | severity/traffic status ≠ ok or anomaly model failed (Inv 4) → `MODEL_DEGRADED` |
| `R-OPERATOR-STOP-HOLD-01` | a person stopped the case (`ESCALATE_TO_HUMAN`, `MARK_DATA_UNTRUSTED`) and no person has started it again or closed it → `HOLD_FOR_HUMAN` |
| `R-OPERATOR-PRIORITY-01` | a person set the priority (`CHANGE_PRIORITY`) → it stays until the case is closed, also when a model fails; the reason names the priority that the checks alone give, if there is one |
| `R-DATA-QUALITY-HOLD-01` | data-quality anomaly (Inv 2) → `HOLD_FOR_HUMAN`. A CRITICAL priority is lowered to HIGH, and the record says so in its own sentence |
| `R-LOW-CONFIDENCE-HOLD-01` | `overall_confidence < 0.6` (§5.8) → `HOLD_FOR_HUMAN` |
| `R-LOCATION-OUTSIDE-SERVICE-AREA-01` | the report's coordinates are more than `JEVCITY_SERVICE_RADIUS_KM` (default 50) from the Peshawar service centre (34.0151, 71.5249), or more than 15 km from the centroid of the zone it names (haversine) → `HOLD_FOR_HUMAN`, no unit assigned automatically, reason states each distance that exceeds its limit, to 0.1 km. The zone test binds first beyond about 25 km from the centre (the zone centroids lie 3 to 11 km from it), so the radius setting can only tighten the area, never widen it. Not evaluated when an upstream model failure already gives `MODEL_DEGRADED` (nothing is dispatched automatically on either path). Held, not rejected, so a real emergency just outside the area still reaches a person; an operator can still dispatch it. A report with no usable coordinates is inside by construction. Applies in every Laya mode and leaves the frozen Laya gates and every other rule unchanged (`test_service_area.py`) |
| `R-INV-5-CRITICAL-NEEDS-TWO-SIGNALS-01` | CRITICAL requested with < 2 independent signals (Inv 5) → blocked |
| `R-LAYA-CRITICAL-BLOCKED-INSUFFICIENT-SIGNALS-01` | Laya suggests CRITICAL and the final priority is lower (Inv 10) → blocked. Not written when the models themselves reached CRITICAL and a later rule lowered it: Laya was not what policy refused then |
| `R-LAYA-LOW-ANSWER-CONFIDENCE-01` | Laya `answer_confidence < 0.5` → `HOLD_FOR_HUMAN` |
| `R-LAYA-HUMAN-REVIEW-SUGGESTED-01` | Laya `needs_human_review` true → `HOLD_FOR_HUMAN` |
| `R-LAYA-FALLBACK-POLICY-ONLY-01` | Laya degraded/invalid/timeout (Inv 12) → policy-only decision |
| `R-LAYA-MODEL-DEGRADED-01` | Laya status not ok but policy operating → `MODEL_DEGRADED` state marker |
| `R-CONTENTION-ESCALATE-01` | required resources unavailable → `CONTENTION_ESCALATION` (no fake success) |
| `R-TRUST-DOWNWEIGHT-01` | mean stream veracity < 0.7 (enhancement 1 trust scoring) → priority stepped down one level; flagged fake sources named in the reason. A step from MEDIUM to LOW would cancel the dispatch, because LOW sends no unit, so that case is also held for a person |
| `R-EQUITY-UNSERVED-01` | E2 position = EQUITY and incident zone is underserved → priority raised one step (step-up recorded as the matched rule). Invariant 5 still binds: the step-up never produces CRITICAL unless two independent model signals support it (`test_equity_cannot_mint_critical_without_two_signals`), and never undoes a data-quality downgrade |
| `R-ECO-ELECTRIC-FIRST-01` | E2 position = ECO → allocation picks the candidate with the highest `eco_score` (electric-first) |
| `R-AUTO-APPROVE-01` | all gates pass → `AUTO_APPROVED` (source `laya_proposed` iff Laya matched, else `policy_finalized`) |

## Guardrail precedence (order `decide()` applies)

`REJECTED_INPUT` → `MODEL_DEGRADED` (upstream ML) → `HOLD_FOR_HUMAN` (DQ / low overall /
outside service area / low Laya AC / review suggestion) → `MODEL_DEGRADED` (Laya-only) →
`CONTENTION_ESCALATION` → `AUTO_APPROVED` (with `OVERRIDE_ACTIVE` possible later via
operator override on any decidable record).

A state is decided in this order. The priority is worked out before the holds are applied:
severity model → invariant 5 → data quality → equity step-up → trust step-down.

## An incident that already has a unit

An incident is decided again when a new report about it arrives or the policy position
changes. The unit it already has is not forgotten, not released and not doubled:

- An approved new decision keeps the unit and sends no second one.
- A hold sends no **new** unit. The unit of the earlier decision stays on the record.
- A new report that cannot be read leaves the accepted case as it was. The audit log gets a
  `REPORT_REJECTED` entry, and no decision is made from it.
- `ESCALATE_TO_HUMAN` and `MARK_DATA_UNTRUSTED` on an approved case stop its unit where it is.
  The unit stays reserved until a person confirms it with `ASSIGN_RESOURCES` or dismisses the
  incident. `OVERRIDE_AUTOMATION_HOLD` is refused (422) when there is no hold to lift.
- A new report does not undo what a person decided: a stopped case stays held, and a priority
  that a person set stays. A confirmed unit goes on from where it stopped.
- A new report that raises a new doubt can hold a confirmed unit again. A person then decides.

Evidence: `tests/jevcity/test_redecision.py`, `tests/jevcity/test_audit_record.py`.

## Override friction (enhancement 4 — server-classified tiers)

Friction is applied **after** the guardrail, at the override API, and never lets a
client bypass it: the server re-classifies each override into an impact tier and
rejects missing acknowledgements with 422.

| Tier | When | Required (else 422) |
|---|---|---|
| `LOW` | everything not listed below, including lowering a priority and dismissing an incident that holds no units | `operator_id` + `reason` only (Invariant 7) |
| `HIGH` | any priority raise on a non-life-safety incident, a dismissal of an incident that holds units, or `ASSIGN_RESOURCES` | + `impact_ack=true` + `context_code` |
| `BREAK_GLASS` | a priority raise on a life-safety incident (fire or accident) | + `break_glass=true` |

A life-safety priority raise is checked first, so it is `BREAK_GLASS` and never `HIGH`.
Dismissing a fire is therefore `HIGH` (it releases units), not `BREAK_GLASS`: only a
priority raise is break-glass. The classifier is `jevcity/decision_engine/friction.py`.

`new_priority` is honored only for `CHANGE_PRIORITY` — stray values are normalized to
`None` client- and server-side so they can never escalate the tier. Tier, `context_code`
and `break_glass` are stored on the override record and its audit entry. A re-override
of an already-overridden decision is graded on its own projected impact like any other
override (a no-op `CHANGE_PRIORITY` is LOW; another life-safety priority raise is
BREAK_GLASS). Evidence: `tests/jevcity/test_friction.py`.

## Plan §6 six scenarios → tests (in `test_guardrail_invariants.py` unless noted)

1. Laya CRITICAL with one supporting signal → blocked: `test_inv10_laya_alone_cannot_force_critical`
2. AUTO_APPROVED low answer confidence → HOLD: `test_laya_low_answer_confidence_holds`
3. Laya ignores a data-quality anomaly → guardrail overrides: `test_plan6_laya_ignores_dq_anomaly_guardrail_overrides`
4. Laya recommends an unavailable resource → allocator corrects (escalates, no fake success): `test_plan6_laya_unavailable_resource_allocator_escalates` (+ `test_allocation.py`)
5. Laya contradicts the rules → rules win: `test_inv5_*`, `test_inv9_laya_invalid_fails_closed`
6. Laya proposes action from adversarial text → policy ignores text: `test_notes_never_reach_state_or_render`, `test_adversarial_notes_flagged_not_followed` (`test_simulation.py`)

## Confidence gates (§5.8 dual-gate)

- `OVERALL_GATE = 0.6` on `overall_confidence`: the lowest of severity confidence, traffic
  confidence and `1 - data-quality score` (Laya excluded). A model that gives no confidence
  counts as 0.
- Read the gate for what it is. The severity model is almost always very sure of itself, because
  it learned rules, and the traffic "confidence" is computed from the width of a prediction
  interval; it is not a probability of being right. In practice the gate reacts mainly to doubtful
  data. It does not show that a decision is correct 60% of the time.
- `LAYA_ANSWER_CONFIDENCE_GATE = 0.5` on derived `answer_confidence`.
- Details + measured calibration: [`CONFIDENCE_CALIBRATION.md`](CONFIDENCE_CALIBRATION.md).
