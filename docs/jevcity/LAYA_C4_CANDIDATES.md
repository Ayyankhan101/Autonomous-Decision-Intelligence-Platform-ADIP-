# LayA C4 replacement screening

The existing sign-off names the typed-decisions checkpoint. No replacement
approval was found in the project records. Two public candidates in the
local cache were screened offline. Neither passed C4, and neither was added
to the Civic runtime.

| Checkpoint | Hub revision | Accuracy ≥ 0.70 | ECE ≤ 0.15 | Median latency | C4 |
|---|---|---:|---:|---:|---|
| Existing typed-decisions baseline | `f9e501c2080cc57c13d6887820329758f5351125` | 0.5674 | 0.3196 | 248 ms | Fail |
| `aac6fef/laya-mlx` | `20aed815fc6acde75733882e7ec0e3f28aeb9717` | 0.5794 | 0.1041 | 249 ms | Fail |
| `aac6fef/laya-multilingual-mlx` | `f2b4faf51023039425946074e2cf1361d2db11d5` | 0.2420 | 0.6398 | 88 ms | Fail |

Both candidates are MLX conversions of Convai Innovations models. Hugging
Face metadata for the evaluated revisions lists Apache-2.0. [English checkpoint card](https://huggingface.co/aac6fef/laya-mlx) · [Multilingual checkpoint card](https://huggingface.co/aac6fef/laya-multilingual-mlx)

Both screens used native `laya-mlx==0.2.0`, FP16, batch size 8, and two passes
over the same 84 synthetic policy-agreement fixtures. The fixture, question,
and state-renderer hashes matched the baseline. Both passed the harness's
repeatability check. The baseline revision comes from the checkpoint card.
The two new reports capture their tested revisions directly. C4 evaluates
policy agreement on these fixtures.

## Reproduce offline

With the selected Hub snapshot already cached, run the pinned evaluation.
The candidate flags apply only to this command. Staging stays on mock advice.
Passing C4 is required before considering a checkpoint for staging approval.

```sh
HF_HUB_OFFLINE=1 HF_HUB_DISABLE_IMPLICIT_TOKEN=1 \
  uv run --locked --python 3.13 python evals/run_jevcity_eval.py \
    --file fixtures/jevcity_decisions.jsonl --strict --repeats 2 \
    --checkpoint aac6fef/laya-mlx \
    --checkpoint-revision 20aed815fc6acde75733882e7ec0e3f28aeb9717
```

The report records the repository, pinned revision, frozen gates, and
evaluation hashes. The local staging evidence directory contains both
reports and their checksums at `~/.local/state/adip-civic-live/c4-candidates-gCSOBD`.
