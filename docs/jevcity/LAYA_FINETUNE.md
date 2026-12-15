# LayA scorer fine-tuning and frozen C4

The tuned candidate failed strict C4. Civic staging continues to serve mock
LayA advice. The authenticated staging state returned `laya_mode=mock` and
`feed_mode=live`.

| Check | English base | Tuned | C4 requirement |
| --- | ---: | ---: | ---: |
| Accuracy | 0.5794 | 0.5952 | >= 0.70 |
| Expected calibration error | 0.1041 | 0.1100 | <= 0.15 |
| Deterministic across two runs | Yes | Yes | Yes |

Native inference used Apple Silicon with `laya-mlx==0.2.0` and `mlx==0.32.2`.
Strict evaluation exited 1. Median recorded latency was 242.432 ms and the
maximum was 3086.311 ms. Both reports matched on the 84 fixtures, question and
renderer hashes, batch size, repeat count, and gate thresholds. The fixture
SHA-256 is `9897496d246cc00aab2aafdb2a5b6fd7332107b8ed259d6cfaa2f92a88db43fe`.
These synthetic fixtures measure agreement with deterministic policy labels.

## Follow-up diagnosis

| Frozen C4 question | English base accuracy | Tuned accuracy |
| --- | ---: | ---: |
| Priority | 51.19% | 53.57% |
| Human review | 67.86% | 70.24% |
| Resource type | 54.76% | 54.76% |

Priority and resource type have the lowest accuracy. Of the 261 retained
training records, 112 were low priority and 26 were critical. The four
resource labels had 64 to 67 records each, so their overall training counts
are already close. The available JevCity development and calibration manifests use simulator
policy labels. For a follow-up experiment, obtain separately reviewed cases
with varied priority and resource decisions, split them by incident before
training, and review errors on that development split before running C4 again.

## Checkpoint identity

The local checkpoint is
`~/.local/state/adip-civic-live/laya-finetune.x5hHpM/checkpoint`.
Its base is `aac6fef/laya-mlx@20aed815fc6acde75733882e7ec0e3f28aeb9717`.

| File | SHA-256 |
| --- | --- |
| `model.safetensors` | `e2024d8df4e2165c99dad8919593149ef33a99b1aaee19f7c276e4e59a8eff9c` |
| `rl_agent_config.json` | `33e31e2186aa72e6064a7526d1ef094a7ba3df8953551ebfb2cc90649616c95c` |
| `training_manifest.json` | `697fd751d9dbbff79b3d7cc8099fc0bf784e77022ee35a33c488ae67a92162c3` |

The scorer was trained while the encoder and decision transformer were frozen.
The simulator generated training, validation, and calibration inputs from
seed groups starting at 1200, 2200, and 3200, with 24, 6, and 8 sessions
respectively. Removing exact C4 matches, cross-split duplicates, and repeated
inputs left 261 training, 61 validation, and 84 calibration records. Validation
selected epoch 24. Validation accuracy rose from 0.6120 to 0.6284 and negative
log-likelihood dropped from 0.8778 to 0.8008. The manifest records split hashes,
training source hash, and hyperparameters. The native runtime logged an
inherited temperature clamp for the `choice:11+` bucket, which is outside the
frozen C4 question sizes.

## Evidence and replay

The private run directory contains `training.log`, `c4.log`, `c4.json`, and
`regression.log`. The SHA-256 of `c4.json` is
`c8c6ef67c06a49bdfd7dc508b261020f8b053f4a7a692f899db869b6b6e15476`.
The backend regression reported 691 passed, 7 deselected, and one Starlette
TestClient deprecation warning. Ruff passed.

```sh
run_dir="$HOME/.local/state/adip-civic-live/laya-finetune.x5hHpM"
HF_HUB_OFFLINE=1 HF_HUB_DISABLE_IMPLICIT_TOKEN=1 uv run --locked --python 3.13 \
  python evals/run_jevcity_eval.py --file fixtures/jevcity_decisions.jsonl \
  --strict --repeats 2 --local-checkpoint "$run_dir/checkpoint"
```

Training inputs, weights, and run logs stay in the private run directory.
Reverting the fine-tuning commit removes the experiment code and documentation.
