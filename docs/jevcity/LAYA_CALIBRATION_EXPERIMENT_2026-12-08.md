# JevCity Laya calibration experiment — 2026-12-08

This is a synthetic-policy confidence experiment using the previously selected `review_clarified` question variant. The production question and checkpoint remain unchanged. Temperatures are fit separately for the three question outputs by minimizing negative log likelihood over a fixed grid.

The manifest `datasets/jevcity/laya-calibration-v1/manifest.json` contains 36 calibration states from simulator sessions 120–122 and 36 test states from sessions 201–203. Seeds were selected by input-duplication checks before model scoring. Labels come from JevCity policy, not independent incident reviewers. The prior 24-case test and 84-case regression set were not used to fit these temperatures.

| Test metric | Raw | Temperature calibrated | Gate |
|---|---:|---:|---:|
| Accuracy | 0.6296 | 0.6296 | ≥ 0.70 — fail |
| Pooled ECE (15 bins) | 0.3456 | 0.1438 | ≤ 0.15 — pass |
| Mean negative log likelihood | 1.0042 | 0.7189 | reported only |

Fitted temperatures were 0.25 for priority, 4.0 for human review, and 0.25 for resource type. All three reached a grid boundary, and the test set is small. The grid of that run was 0.25 to 4.0; `evals/calibrate_jevcity.py` now searches 0.1 to 12.0, and the stored result was not rerun. Per-question calibrated ECEs remain above 0.15. There were no invalid model responses in either split. The original evaluation runner reproduced the raw test accuracy and ECE in `evals/results/eval-jevcity-1796709879.json`.

The full artifact is `evals/results/calibration-jevcity-20261208.json`. Run `uv run python evals/calibrate_jevcity.py --manifest datasets/jevcity/laya-calibration-v1/manifest.json --variant review_clarified --output evals/results/calibration-jevcity-20261208.json` to reproduce. The calibration code does not write to the live adapter. Classification remains below the frozen gate, so this result does not justify deploying the variant or claiming real-world calibration. Independent incident labels are still required for application validation.
