# ADIP 5 — Milestone 2A: Laya evidence and calibration

This research-only module captures actual structured Laya input from isolated mock-policy synthetic scenarios. It does not modify the production adapter, guardrails, dashboard or resource allocation. Mock-policy context is held fixed so alternative question variants receive identical inputs. The evaluation is not a real emergency dispatch study.

## Generate blinded cases

From the repository root:

```sh
uv run python -m evidence_workbench.intelligence collect evidence_workbench/proof-output/intelligence-m2 --per-split 24
```

This creates 72 cases: 24 development, 24 calibration and 24 held-out test, with disjoint session seeds. To increase sample size, use a new directory and 48 or 120 per split (multiples of 12). The generated directory must not already exist. Keep `cases.json` private from reviewers; it contains model input with upstream ML outputs. Give each reviewer only their own CSV. Use two distinct reviewers working independently; preferably qualified emergency-response professionals for a credible study. Do not supply model outputs or agree on labels together. Reviewer identifiers are self-reported, not authenticated. Do not include personal identifying information in the file.

## Review instructions (synthetic exercise only)

Read the `evidence_json` column; preserve `case_id` and `evidence_json`. Fill `reviewer_id` (one pseudonymous identifier per CSV), `priority` (LOW, MEDIUM, HIGH, CRITICAL), `resource` (ambulance, fire_truck, police_unit, flood_response_unit, traffic_management_unit, none), and `human_review` (true, false). These are research rubric labels, not emergency instructions. Priority refers to urgency: LOW routine, MEDIUM needs attention, HIGH significant risk, CRITICAL immediate life-safety or major city impact. Resource means most appropriate primary type or none; human_review means material uncertainty, contradictory evidence, or a missing prerequisite that requires human judgment before simulated allocation. The record has limited fleet context (ambulance count and competing incidents); reviewers must not invent unavailable facts. Use human_review=true when missing information is material. Do not use the model or the existing policy to generate labels.

Return the completed CSV files under their original names. Then:

```sh
uv run python -m evidence_workbench.intelligence freeze evidence_workbench/proof-output/intelligence-m2
uv run python -m evidence_workbench.intelligence evaluate evidence_workbench/proof-output/intelligence-m2
```

The freeze command checks complete rows, exact evidence, distinct reviewers, case hashes, and retains disagreements. Only full-consensus cases are used in primary metrics; the agreement table and excluded cases must be reported. This selection may bias results toward easy cases. Minimum eight agreed cases per split is a smoke-study floor, not scientific adequacy. If insufficient, create a new larger study rather than changing the held-out labels. For a stronger study, arrange a separate independent adjudication protocol before collecting data.

Evaluation requires Apple Silicon with the existing laya-mlx runtime. It makes sequential research-only predictions (not the production timeout/circuit-breaker path). The original production questions and a clarified variant are compared on development macro F1, then review and resource accuracy. The selected variant is frozen before calibration/test. Temperature is selected by calibration NLL from a predeclared grid; this rescales already-reported probabilities, not raw logits, and cannot reverse checkpoint clamping or change the predicted class. The test report contains original/selected raw metrics, selected calibrated metrics, fixed threshold risk/coverage, confusion matrix, class support, missing predictions, review false negatives, and reviewer agreement. Probability scores are conditional on valid predictions; accuracy includes failures. Risk/coverage is priority classification only, never a dispatch authorization. No accuracy threshold is claimed as a deployment gate. Do not repeatedly tune on the same held-out test.

Run the local unit checks:

```sh
uv run python -m pytest -q evidence_workbench/test_intelligence.py
uv run pytest -q tests/jevcity
```

The generated files are intended to be local under proof-output. Inspect `.gitignore` and `git status` before staging. Send `evaluation.json` and the agreement totals for analysis; do not send identifying information. Real-world collision prediction feature engineering, independent real-world outcomes, live production calibration and WebGL integration are separate future milestones.
