# Professional Practices — fairness, accountability, oversight, privacy, limitations

Plan Phase 6: write-up "tied directly to implemented controls". Every claim below
names the control and its test. JevCity is a **simulated** command center (plan §1) —
scope limits are stated honestly instead of papered over.

## Fairness

- **No protected attributes exist in the pipeline.** Features are incident type,
  zone (geographic), severity hints, model outputs, and resource counts
  (`features/engineer.py`); `LayaState` carries no demographic fields
  (`STATE_BUILDER.md`). Fairness metrics across demographic groups are therefore
  **not computable and not claimed** — what would be needed: incident reports
  containing person-level attributes, a fairness evaluation slice definition, and
  thresholds agreed with stakeholders (post-MVP, plan §10 territory).
- **Zone-level fairness proxy:** allocation prefers same-zone resources
  (`allocate_for_incident`), and contention escalates rather than silently starving a
  zone (`test_contention_escalation_state_not_false_success`). No measured
  cross-zone disparity report exists yet — listed under limitations.
- Synthetic incidents only (seeded simulator); no real-city population to be
  biased against or in favor of.

## Accountability

- **Every automated decision is attributable**: `policy_version`, model versions
  (`sev-gb-1.0.0`, `traffic-gbr-1.0.0`, `anom-ml-1.0.0`,
  `aac6fef/laya-typed-decisions-mlx`), Laya metadata, matched rules, and reasons are
  recorded per decision and per audit entry (Phase 4 contract,
  `test_audit_phase4.py`).
- **Human actions are attributable**: overrides require non-empty `operator_id` and
  `reason` (Invariant 7, API 422, `test_override_entry_records_actor_and_reason`).
- **The record shows a later edit**: SQLite triggers refuse update and delete (Invariant 8),
  and a hash chain finds a changed entry (`test_update_blocked_by_trigger`,
  `test_delete_blocked_by_trigger`, `test_chain_detects_payload_tamper`). A rewrite of the whole
  file is not detected. Export: `python tools/export_audit.py`.
- **Routes are frozen**: a ledger test fixes 33 method and path pairs
  (`test_route_set_is_frozen_and_audit_is_read_only`). Ten more (sign-in, history, audit chain)
  must each have a row in the permission table (`test_every_route_of_the_app_has_a_row`): 43 in
  total. CI runs both.
- **Failures are recorded, not hidden**: model errors/timestamps/statuses land in
  the same audit trail (`test_audit_phase4.py`); C4 evaluation gate failure is
  reported as a warning in CI, never suppressed (green-wash policy).

## Human oversight

- **Automation stops where confidence does**: `HOLD_FOR_HUMAN` for low overall
  confidence, low Laya answer confidence, DQ anomalies, model failures, and Laya's
  own review suggestion (`GUARDRAIL.md` rules; `test_guardrail_invariants.py`).
- **Humans outrank the model**: `OVERRIDE_ACTIVE` via `POST /api/overrides`;
  dashboard override modal records actor + reason; Laya suggestions are displayed
  separately from the finalized priority (divergence indicator) — the operator sees
  *proposal vs decision*, never only the model output (`ARCHITECTURE.md` §Decision
  authority, inspector test `test_dashboard_phase5.py`).
- **Uncertainty escalates instead of acting**: `CONTENTION_ESCALATION` when
  resources are short, `MODEL_DEGRADED` on upstream failure (Inv 4), CRITICAL
  blocked without two independent signals (Inv 5) — all human-routing states.
- **The What-If route stays sandboxed**: isolated Laya cache namespace, no live audit writes,
  `dry_run=true` marked (`test_whatif.py`, Inv 6/15). The dashboard no longer has a What-if page.

## Privacy

- **No personal data in scope**: incidents are synthetic (types, zones, counts);
  no names, IDs, contact details, or location traces of persons exist in the schema
  — nothing to redact (honest scope statement, not a claim of anonymization).
- **Untrusted text never reaches the model raw**: the text of a note never enters the Laya
  state (Invariant 16, `test_notes_never_reach_state_or_render`). The two other text fields are
  stripped of control characters and cut to 64 characters
  (`test_adversarial_free_text_is_cleaned_and_bounded`). The data-quality model sees only that a
  note is present, never what it says (`test_adversarial_notes_flagged_not_followed`).
- **Audit reasons contain machine-generated strings** (rule IDs, model outputs,
  template text) — not raw free-text reports.
- **Model inputs are minimized**: compact `LayaState` only (state-builder fields),
  hashed for integrity; no report bodies, no history dumps.

## Limitations (carried, never green-washed)

1. Laya accuracy/ECE **fail the frozen gates** (accuracy 0.5674 / ECE 0.3196 on the
   84-state fixture; 0.6296 / 0.3456 on the 36-state held-out test, vs 0.70 / 0.15;
   `evals/results/eval-jevcity-1791750086.json`, `eval-jevcity-1796709879.json`) —
   advisory trust bounded by guardrail design
   (`LAYA_MODEL_CARD.md`, `CONFIDENCE_CALIBRATION.md`).
2. Confidence uncalibrated (ERRATA C3); dual gates are interim mitigation.
3. Single pinned checkpoint, English-only, float16; `laya-serve` sidecar claims
   unverified (ERRATA C1).
4. Synthetic-only incidents and labels generated from JevCity policy — no
   real-city validation, no fairness measurement.
5. Sign-in exists and a public mock demo is hosted. Neither is hardened for production, and
   scaling is out of scope (plan §1).
6. Cross-zone resource-arrival parity unmeasured (see fairness note).
