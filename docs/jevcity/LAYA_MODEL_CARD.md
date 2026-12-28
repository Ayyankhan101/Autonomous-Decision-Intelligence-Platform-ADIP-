# Laya Model Card — JevCity advisory decision model

Plan §Phase 6 ("Laya model card"), signoff item 28 (model card, question schema
version, limitations, guardrail design). Companion: [`CHECKPOINT_CARD.md`](CHECKPOINT_CARD.md),
[`CONFIDENCE_CALIBRATION.md`](CONFIDENCE_CALIBRATION.md), [`GUARDRAIL.md`](GUARDRAIL.md).

## Model details

| | |
|---|---|
| Purpose | Advisory triage of city incident decisions: priority, human-review need, recommended resource type |
| Runtime | On a Mac: `laya-mlx==0.2.0` (Apple MLX, in-process; ERRATA C1). Public demo: the fine-tuned version as ONNX with 8-bit weights on AWS Lambda (`deploy/aws/laya`) |
| Checkpoint | On a Mac and in CI: `aac6fef/laya-typed-decisions-mlx`. Public demo: `laya-ft-v1`, fine-tuned from it (see checkpoint card) |
| Router model | `typed-decisions` |
| Question schema | `QUESTIONS_VERSION = q-0.1.0` — `docs/jevcity/LAYA_QUESTIONS.md` |
| State contract | `jevcity/decision_engine/laya_adapter/state_builder.py` — `docs/jevcity/STATE_BUILDER.md` |
| Output contract | `NormalizedLayaResponse` (`jevcity/schemas/laya.py`), validated by `normalize.py` (fail closed, Invariant 12) |

## Intended use

- Advisory input to the JevCity guardrail. **Laya never has final authority**: every
  suggestion passes the rule-based policy (`decide()`), which can block, downgrade, or
  hold the result (`GUARDRAIL.md`).
- Three typed questions only (plan §3.1.1, Invariant 14: no score questions for MVP).
- Deterministic demo replay: mock mode answers are a pure function of state.

## Out-of-scope use

- Autonomous dispatch or actuation without guardrail approval.
- Any decision where Laya output is used without policy finalization (the API only
  exposes finalized decisions).
- Non-incident domains, other languages (English checkpoint; multilingual variant not
  pinned), or states outside `LayaState` (free text never reaches the model, Inv 16).

## Inputs and outputs

- Input: compact `LayaState` (incident fields + model outputs, bounded, hashed sha256)
  plus the frozen `QUESTIONS` payload.
- Output per question: choice/noul answer with distribution; `answer_confidence` is
  **derived** by the normalizer (top-of-distribution probability) — upstream does not
  provide it (ERRATA C2, verified live Phase 3). Treat as **uncalibrated** (ERRATA C3).
- On any validation failure: `LayaStatus.INVALID_RESPONSE`, `error_code` recorded,
  guardrail falls back to policy (fail closed).

## Evaluation

Fixture set: `fixtures/jevcity_decisions.jsonl` (n = 84, labels = policy-only
ground truth: governed priority, non-Laya hold rules, `FALLBACK_RESOURCE` type
mapping — re-anchored away from the mock proposer's answers), runner
`evals/run_jevcity_eval.py`, honesty contract in `tests/jevcity/test_eval_model.py`.

### Pinned checkpoint

Measured (`evals/results/eval-jevcity-1791750086.json`, and the same again on 28 December 2026):

| Metric | Measured | Gate (ERRATA C4, frozen) | Verdict |
|---|---|---|---|
| Accuracy | 0.5674 | ≥ 0.70 | **FAIL** |
| ECE | 0.3196 | ≤ 0.15 | **FAIL** |
| Determinism (repeats) | pass | exact repeat | pass |
| Priority accuracy | 0.619 | — | reported (never predicts CRITICAL: 9/9→HIGH) |
| needs_human_review accuracy | 0.3333 | — | reported (always-review noul bias: 84/84) |
| recommended_resource_type accuracy | 0.750 | — | reported (ACCIDENT→TMU mis-mapping: 21/21) |

C4 gates are frozen and CI reports the failure as a warning + step summary — the
numbers above are never green-washed. `render_state` enrichment was tested and hurt
(0.5476) — rejected.

### Fine-tuned version (`laya-ft-v1`, 28 December 2026)

`evals/finetune_laya.py` trained the last 6 encoder layers and the decision heads on 1,800 seeded cases. No
training case is in a test set (`tests/jevcity/test_finetune_data.py`). The gates and the questions are the
same as before.

| Test set | Cases | Pinned: accuracy / ECE | Fine-tuned: accuracy / ECE | Fine-tuned, as served on AWS |
|---|---|---|---|---|
| `fixtures/jevcity_decisions.jsonl` | 84 | 0.5674 / 0.3196 | 0.9444 / 0.0536 | 0.9444 / 0.0539 |
| `laya-calibration-v1` test | 36 | 0.6204 / 0.3680 | 0.9444 / 0.0547 | 0.9444 / 0.0548 |
| `laya-experiment-v1` test | 24 | 0.6250 / 0.3736 | 0.9444 / 0.0558 | 0.9444 / 0.0556 |
| `laya-finetune-v1` test | 300 | 0.6245 / 0.3761 | 0.9900 / 0.0078 | 0.9900 / 0.0075 |

| Accuracy on the 84 fixtures | Pinned | Fine-tuned | As served on AWS |
|---|---|---|---|
| Priority | 0.619 | 0.8333 | 0.8333 |
| Needs human review | 0.3333 | 1.0 | 1.0 |
| Recommended resource type | 0.750 | 1.0 | 1.0 |
| Accuracy ≥ 0.70 and ECE ≤ 0.15 | **FAIL** | pass | pass |
| Exact same numbers when asked again | pass | pass | **FAIL**, see below |

Reports: `evals/results/eval-jevcity-*.json` with the numbers 1798418023, 1798418115, 1798418128 and
1798418566 (fine-tuned), 1798418760, 1798418786, 1798418798 and 1798419133 (pinned), 1798419635, 1798419736,
1798419807 and 1798420658 (on AWS).

What these numbers do **not** show:

- **They do not measure real emergencies.** The labels are what the JevCity policy decides about simulated
  cases. A high score means that Laya learned to agree with our own rules. No expert labelled anything.
- **The fixtures are few.** The 84 cases are about 12 situations, repeated in 7 simulated sessions with other
  surroundings. The three older sets repeat the same situations, which is why they give the same accuracy.
  All 14 wrong priorities come from two of these situations. Both have reports with conflicting injury
  counts, and both times Laya answers one level too high.
- **The gate looks at all three questions together.** The confidence of the priority alone is off by 0.16 to 0.17
  (ECE) on the three older sets, which is more than 0.15.
- **The 300 cases are close to the training cases.** Other seeds, but the same generator.
- **On AWS the confidence is not exactly repeatable.** In a separate check without a report, 60 repeated
  questions gave the same choice every time, but the confidence differed by up to 0.007 between copies of the
  function. The decision record keeps the
  answer that was used.

The policy decides as before, whatever Laya answers. Laya still never sets the priority or approves a case.

### Latency

On AWS: median 2.7 s per 3-question decision when the model is in memory, and 7.7 s for the slowest decision of
the four sets. After 8 s the server stops waiting and the policy rules decide without Laya
(`MODEL_DEGRADED`, or a hold when a rule asks for one). Each question goes to its own copy of the function, with
3,008 MB and about 1.7 processors, the most that this AWS account allows. After a quiet time the model first loads
for about 10 s. The server asks for that as soon as a visitor comes.

Latency of the pinned checkpoint on a Mac: median 244 ms per 3-question decision (M1 Pro, held-out run,
`evals/results/eval-jevcity-1796709879.json`). The 61.6–93.6 ms in
`benchmarks/results/latency-AppleM1Pro-*.json` were measured with `aac6fef/laya-mlx`, the ticket
model of the base platform. That is a different checkpoint, so they say nothing about JevCity.

## Limitations

1. Confidence is treated as uncalibrated in the running system (ERRATA C3). For the pinned checkpoint a
   temperature fit exists as an offline experiment (`evals/results/calibration-jevcity-20261208.json`) and is
   not used. The fine-tuned version has its own temperatures, fitted on simulated cases only. The
   dual-gate design (`OVERALL_GATE = 0.6`, `LAYA_ANSWER_CONFIDENCE_GATE = 0.5`) is the interim
   control. The first gate does not use Laya, and in practice it reacts mainly to data quality
   (`GUARDRAIL.md`, Confidence gates).
2. The pinned checkpoint is below the frozen gate, and the fine-tuned one is above it only against our own
   rules — advisory trust must stay bounded; guardrail rules, not Laya, carry the safety case.
3. `needs_human_review` accuracy of the pinned checkpoint is weak (0.3333) — its suggestion is treated as one
   input to policy holds, never as a sole authority either way.
4. Trained/fine-tuned upstream on synthetic decision tasks; JevCity incident states
   are themselves synthetic (seeded simulator). No real-city validation.
5. Single language. On a Mac float16 (numerical parity story: BLUEPRINT §8.12), on AWS 8-bit weights.

## Fairness, oversight, privacy

See [`PROFESSIONAL_PRACTICES.md`](PROFESSIONAL_PRACTICES.md) — each claim there is
tied to an implemented control and its test.
