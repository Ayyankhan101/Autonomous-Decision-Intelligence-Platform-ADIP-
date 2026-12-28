# Confidence Calibration

ERRATA C2/C3/C4 + plan §5.8 (dual-gate correction). This is the single wording
everywhere: **Laya confidence is uncalibrated until JevCity-fixture-measured.**

## Two numbers, two roles

| Number | Where | Role |
|---|---|---|
| `answer_confidence` | Laya answers — **derived** by `normalize.py` (top-of-distribution probability); upstream does not provide it (verified live Phase 3) | Gate only: `LAYA_ANSWER_CONFIDENCE_GATE = 0.5` — low AC → `HOLD_FOR_HUMAN` (`R-LAYA-LOW-ANSWER-CONFIDENCE-01`) |
| `overall_confidence` | Decision record — `guardrail/confidence.overall_confidence()` = min(severity conf, traffic conf, 1 − data-quality badness) — **excludes Laya structurally** | Gate: `OVERALL_GATE = 0.6` — low → `HOLD_FOR_HUMAN` (`R-LOW-CONFIDENCE-HOLD-01`) |

Laya is also **structurally ineligible** as an independent CRITICAL signal
(`critical_signal_count` has no Laya parameter — Invariant 10, tested
`test_laya_not_counted_as_independent_signal`).

`confidence` vs `answer_confidence` on a normalized answer: `confidence` = raw top
probability, `answer_confidence` = gated number (post temperature-fit when available,
else raw). Gates read `answer_confidence` only.

## Measured calibration (frozen gate, honest verdict)

Runner: `evals/run_jevcity_eval.py` on `fixtures/jevcity_decisions.jsonl`.

| | Measured | Gate (ERRATA C4, frozen) |
|---|---|---|
| Accuracy | 0.5674 (n = 84) | ≥ 0.70 |
| ECE | 0.3196 | ≤ 0.15 |

Fixture labels are **policy-only ground truth** (governed priority, non-Laya hold
rules, `FALLBACK_RESOURCE` type mapping) — re-anchored away from the mock
proposer's answers so the gate measures policy-agreement, not stub-agreement.

**Both gates FAIL** for the pinned checkpoint, which is what CI and a Mac use. The fine-tuned version that
answers in the public demo passes both on the same cases: accuracy 0.9444, ECE 0.0539, measured on AWS. Its
temperatures were fitted on 240 separate cases. This shows agreement with our own policy rules, not
calibration on real incidents, so the controls below stay as they are
([`LAYA_MODEL_CARD.md`](LAYA_MODEL_CARD.md)).

CI (`macos` strict-eval job) reports the failure as a warning +
step summary — thresholds are frozen, never moved to go green. Honesty contract:
`tests/jevcity/test_eval_model.py` (runner must report measured values, no
self-grading); gate truth: `tests/jevcity/test_fixtures.py`.

## Interim controls while uncalibrated

1. Dual-gate design (§5.8): automation needs `overall_confidence ≥ 0.6` *and* Laya
   `answer_confidence ≥ 0.5` — neither alone approves.
2. CRITICAL requires ≥ 2 independent upstream signals; Laya never counts.
3. All confidence is `ge=0, le=1` schema-constrained; distribution sums validated
   (`_validate_distribution`).
4. Open work: labels from qualified reviewers (`EVALUATION_DATA.md`). Without them no score says how good
   Laya is on real incidents.
